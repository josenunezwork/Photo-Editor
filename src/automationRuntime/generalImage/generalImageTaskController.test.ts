import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, GENERAL_IMAGE_IMAGE_VARIANTS_REVISION, GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION, GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION } from '@/lib/automation/generalImage/imageVariantTypes';
import { digestGeneralImagePixels, seedGeneralImagePixelDigest } from '@/lib/automation/generalImage/pixelDigest';
import { generalImagePixelStringCacheBytes } from '@/lib/automation/generalImage/pixelStringCache';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS, GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA } from '@/lib/automation/generalImage/originalReferenceTypes';
import { dimensionText } from '@/lib/shell/copyFormat';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn, generalImageTestImplementation, generalImageTestReconciliation } from '@/test/generalImageModelFixture';
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GeneralImageImageServiceError, GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController } from './generalImageTaskController';
const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_DEADLINE_RESERVE_MS } from './generalImageDeadlineReserve';

function pixels(bytes: readonly number[], width = 1, height = 1): GeneralImagePixels {
  return { width, height, rgbaBase64: btoa(String.fromCharCode(...bytes)) };
}

function asset(id: string, role: GeneralImageAsset['role'], bytes = [10, 20, 30, 255]): GeneralImageAsset {
  return { id, name: `${id}.png`, role, ...pixels(bytes) };
}

function fixture() {
  const source = asset('source', 'source');
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null }),
    propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
  };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
  let sequence = 0;
  const controller = createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${++sequence}`,
    createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }),
  });
  return { controller, worker, canvas, source };
}

function input(source: GeneralImageAsset, extras: readonly GeneralImageAsset[] = []) {
  return { goal: 'Make this photo look warmer.', assets: [source, ...extras], binding: { documentId: 'doc-1', revision: 2, generation: 3 }, sourceKey: null, sharePreviews: false, maxImageCostMicros: 0 , maxModelCostMicros: 5_000_000} as const;
}

describe('general image task controller', () => {
  it('passes shared allowances and offers one image edit when the worker advertises variants', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.status).mockResolvedValue({
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai',
      model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService: { provider: 'fixture', model: 'image', maxCostMicrosPerCall: 250_000, executionRevision: 'fixture-v1' },
      imageVariants: { version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, executionRevision: GENERAL_IMAGE_IMAGE_VARIANTS_REVISION,
        ready: true, maxVariants: 3, selection: GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION, revocation: GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION },
    });
    worker.spendLedger = vi.fn().mockResolvedValue({ ledgerState: 'ready', assignment: null, unconfirmed: [] });
    worker.setSpendAllowance = vi.fn();
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, {
      kind: 'finish', outcome: 'unsupported', summary: 'No result.', unmet: [],
    }));
    await controller.start({ ...input(source), sharePreviews: true, candidateCount: 1, maxImageCostMicros: 400_000,
      maxModelCostMicros: 600_000, assignmentId: 'shared', assignmentAllowanceMicros: 400_000,
      assignmentModelAllowanceMicros: 600_000, assignmentTotalAllowanceMicros: 1_000_000 });
    expect(worker.setSpendAllowance).not.toHaveBeenCalled();
    expect(worker.propose).toHaveBeenCalledWith(expect.objectContaining({ assignmentId: 'shared',
      assignmentAllowanceMicros: 400_000, assignmentModelAllowanceMicros: 600_000,
      assignmentTotalAllowanceMicros: 1_000_000, imageServicesAllowed: true }), expect.any(AbortSignal));
    expect(vi.mocked(worker.propose).mock.calls[0]?.[0]).not.toHaveProperty('imageVariants');
    controller.dispose();
  });

  it('takes a broad image request through experiment, browser check, critic, and one Keep', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Adjust the tone.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'The warmer candidate meets the request.', issues: [] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([30, 40, 50, 255]), report: { summary: 'Adjusted warmth.', measurements: {} } });
    const task = { ...input(source), sharePreviews: true };
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement', binding: task.binding, sourceKey: null });

    await controller.start(task);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', experiments: 1, modelCalls: 2, selectedCandidateId: 'candidate-1' });
    expect(vi.mocked(worker.propose).mock.calls[0]![0]).toMatchObject({ role: 'planner', previews: [expect.objectContaining({ assetId: 'source' })] });
    expect(vi.mocked(worker.propose).mock.calls[0]![0].intentEpoch).toBe(0);
    expect(vi.mocked(worker.propose).mock.calls[1]![0]).toMatchObject({ role: 'critic', previews: expect.arrayContaining([expect.objectContaining({ assetId: 'source' }), expect.objectContaining({ assetId: 'candidate-1' })]), imageServicesAllowed: false, journal: [], observations: [], previousProgram: null });
    expect(vi.mocked(worker.propose).mock.calls[1]![0].intentEpoch).toBe(0);
    expect(vi.mocked(worker.experiment).mock.calls[0]![0]).toMatchObject({ intentEpoch: 0 });
    expect(vi.mocked(worker.propose).mock.calls[0]![0].browserMeasurement).toBeUndefined();
    expect(vi.mocked(worker.propose).mock.calls[1]![0].browserMeasurement).toEqual(expect.objectContaining({ changedPixels: 1 }));
    expect(vi.mocked(worker.propose).mock.calls[1]![0].browserCompositionEvidence).toBeUndefined();
    expect(vi.mocked(worker.propose).mock.calls[1]![0].feedback).not.toContain('Adjusted warmth.');

    await expect(controller.keep()).resolves.toMatchObject({ status: 'published' });
    expect(canvas.publish).toHaveBeenCalledTimes(1);
    expect(vi.mocked(canvas.publish).mock.calls[0]![0].binding).toBe(task.binding);
    expect(controller.getSnapshot().phase).toBe('published');
  });

  it('records a native layer transform using the canvas replacement receipt', async () => {
    const { controller, worker, canvas } = fixture();
    const wide = { ...asset('source', 'source', [10, 20, 30, 255, 10, 20, 30, 255]), width: 2, height: 1 };
    const region = {
      id: 'region-1', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: 'd1802f7855373b702f3d9553ff46dc49294bbde4094b43070591132c9ac7a57c', maskSha256: 'ea5dbf9596d187e9500f23e9a680109475341cf4e81f7e043f7d97152c10772f',
      width: 2, height: 1, provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1,
      bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5, score: 0.9, scoreKind: 'predicted-iou' as const,
      parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(255, 0)),
    };
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] });
    worker.region = vi.fn().mockResolvedValue({ regions: [region], outcome: { kind: 'alternatives', matchedCount: 3, returnedCount: 1, hasMore: true } });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'geometric', foreground: [[0.25, 0.5]], background: [], box: null } }, explanation: 'Find the subject.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'compose', plan: { kind: 'layer-transform', regionId: 'region-1', x: 0.1, y: 0, scale: 1, rotation: 0, name: 'Move subject' }, explanation: 'Stage the editable transform.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'The transformed layer is ready.', issues: [] }));
    canvas.stageComposition = vi.fn().mockResolvedValue({ stagedId: 'stage-1', pixels: pixels([44, 55, 66, 255, 10, 20, 30, 255], 2, 1), plan: { kind: 'layer-transform', regionId: 'region-1', x: 0.1, y: 0, scale: 1, rotation: 0, name: 'Move subject' } });
    canvas.publishComposition = vi.fn().mockResolvedValue({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement', binding: input(wide).binding, sourceKey: null });
    canvas.releaseComposition = vi.fn().mockResolvedValue(undefined);

    await controller.start({ ...input(wide), sharePreviews: true });
    expect(worker.region).toHaveBeenCalledWith(expect.objectContaining({ taskId: 'task-1', operation: expect.objectContaining({ kind: 'segment' }) }), expect.any(AbortSignal));
    expect(vi.mocked(worker.propose).mock.calls[1]![0].regions).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'region-1' })]));
    expect(vi.mocked(worker.propose).mock.calls[1]![0].regions?.[0]).not.toHaveProperty('alpha8Base64');
    expect(vi.mocked(worker.propose).mock.calls[1]![0].previews).toEqual(expect.arrayContaining([expect.objectContaining({ assetId: 'region-1', role: 'region' })]));
    expect(vi.mocked(worker.propose).mock.calls[1]![0].feedback).toContain('retained 1 alternative from 3 matches');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', regions: [expect.objectContaining({ id: 'region-1' })], candidates: [expect.objectContaining({ stagedCompositionId: 'stage-1' })] });
    await expect(controller.keep()).resolves.toMatchObject({ status: 'published' });
    expect(canvas.publishComposition).toHaveBeenCalledWith({ stagedId: 'stage-1', signal: expect.any(AbortSignal) });
    expect(canvas.publish).not.toHaveBeenCalled();
    expect(controller.getSnapshot().steps[0]).toMatchObject({ form: 'replacement' });
    expect(controller.getSnapshot().journal).toEqual(expect.arrayContaining([expect.objectContaining({ event: 'publish', summary: expect.stringContaining('replacement') })]));
  });

  it('keeps new region overlays overview-first without unrequested host close-ups and invites on-demand inspection', async () => {
    const { controller, worker, source } = fixture();
    const region = {
      id: 'region-1', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: '85b0134ceffc9fbba06039e7645b449c566f4379bd4a1770e1beefeb919e9e8d', maskSha256: 'a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89',
      width: 1, height: 1, provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1,
      bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.9, scoreKind: 'predicted-iou' as const,
      parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(255)),
    };
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] });
    worker.region = vi.fn().mockResolvedValue({ regions: [region], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } }, explanation: 'Find the subject.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stop here.', unmet: [] }));
    await controller.start({ ...input(source), sharePreviews: true });
    const next = vi.mocked(worker.propose).mock.calls[1]![0];
    expect(next.previews.filter(preview => preview.crop)).toEqual([]);
    expect(next.previews).toEqual(expect.arrayContaining([expect.objectContaining({ assetId: 'region-1', role: 'region' })]));
    expect(next.feedback).toContain('Request inspect on a region overlay and source');
    expect(controller.getSnapshot().inspections).toBe(0);
  });

  it('uses the derived effective region for local candidate preservation checks', async () => {
    const { controller, worker } = fixture();
    const wideSource = asset('source', 'source', [10, 20, 30, 255, 10, 20, 30, 255]);
    const wide = { ...wideSource, width: 2, height: 1 };
    const region = {
      id: 'left-object', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: 'd1802f7855373b702f3d9553ff46dc49294bbde4094b43070591132c9ac7a57c', maskSha256: 'ea5dbf9596d187e9500f23e9a680109475341cf4e81f7e043f7d97152c10772f', width: 2, height: 1,
      provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5,
      score: 0.9, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(255, 0)),
    };
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] });
    worker.region = vi.fn().mockResolvedValue({ regions: [region], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'geometric', foreground: [[0.25, 0.5]], background: [], box: null } }, explanation: 'Find the left object.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit target', targetRegionId: 'left-object', explanation: 'Edit only the selected object.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The region check refused the candidate.', unmet: ['Preservation'] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([80, 20, 30, 255, 99, 20, 30, 255], 2, 1), report: { summary: 'Changed both pixels.', measurements: {} } });

    await controller.start({ ...input(wide), sharePreviews: false });
    expect(vi.mocked(worker.experiment).mock.calls[0]![0]).toMatchObject({ targetRegionId: 'left-object' });
    expect(controller.getSnapshot().candidates[0]).toMatchObject({ hardChecks: 'failed', measurement: { maxOutsideMaskDelta: 89 } });
    expect(worker.propose).not.toHaveBeenCalledWith(expect.objectContaining({ role: 'critic' }), expect.anything());
  });

  it('refuses a targeted experiment before dispatch when original protection empties the raw region', async () => {
    const { controller, worker } = fixture();
    const wideSource = asset('source', 'source', [10, 20, 30, 255, 10, 20, 30, 255]);
    const wide = { ...wideSource, width: 2, height: 1 };
    const protectedMask = { ...asset('protected', 'mask', [0, 0, 0, 0, 0, 0, 0, 0]), width: 2, height: 1 };
    const region = {
      id: 'outside-protection', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: 'd1802f7855373b702f3d9553ff46dc49294bbde4094b43070591132c9ac7a57c', maskSha256: 'a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89', width: 2, height: 1,
      provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5, score: 0.9, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(255, 0)),
    };
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] });
    worker.region = vi.fn().mockResolvedValue({ regions: [region], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'geometric', foreground: [[0.25, 0.5]], background: [], box: null } }, explanation: 'Find the protected object.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit target', targetRegionId: 'outside-protection', explanation: 'Edit only the selected object.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The object was protected.', unmet: ['Object edit'] }));

    await controller.start({ ...input(wide, [protectedMask]), sharePreviews: false });

    expect(worker.experiment).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', experiments: 1 });
  });

  it('keeps a canvas-staged source cutout even when the composite pixels are unchanged', async () => {
    const { controller, worker, canvas } = fixture();
    const wide = { ...asset('source', 'source', [10, 20, 30, 255, 10, 20, 30, 255]), width: 2, height: 1 };
    const region = {
      id: 'cutout', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: 'd1802f7855373b702f3d9553ff46dc49294bbde4094b43070591132c9ac7a57c', maskSha256: 'ea5dbf9596d187e9500f23e9a680109475341cf4e81f7e043f7d97152c10772f',
      width: 2, height: 1, provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5,
      score: 0.9, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(255, 0)),
    };
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] });
    worker.region = vi.fn().mockResolvedValue({ regions: [region], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'geometric', foreground: [[0.25, 0.5]], background: [], box: null } }, explanation: 'Find the subject.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'compose', plan: { kind: 'source-cutout', regionId: 'cutout', name: 'Editable subject cutout' }, explanation: 'Stage an editable duplicate.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'The editable layer is ready.', issues: [] }));
    canvas.stageComposition = vi.fn().mockResolvedValue({ stagedId: 'cutout-stage', pixels: wide, plan: { kind: 'source-cutout', regionId: 'cutout', name: 'Editable subject cutout' } });
    canvas.publishComposition = vi.fn().mockResolvedValue({ status: 'published', historyEntryId: 'history-cutout', layerId: 'cutout-layer', form: 'overlay', binding: input(wide).binding, sourceKey: null });

    await controller.start({ ...input(wide), sharePreviews: true });
    await expect(controller.keep()).resolves.toMatchObject({ status: 'published', layerId: 'cutout-layer' });
    expect(canvas.publish).not.toHaveBeenCalled();
    expect(canvas.publishComposition).toHaveBeenCalledWith({ stagedId: 'cutout-stage', signal: expect.any(AbortSignal) });
  });

  it('discards a late object region after a queued direction changes task intent', async () => {
    const { controller, worker, source } = fixture();
    let resolveRegion: (value: { regions: readonly never[]; outcome: { kind: 'alternatives'; matchedCount: number; returnedCount: number; hasMore: boolean } }) => void = () => { throw new Error('Region request was not created.'); };
    worker.region = vi.fn().mockImplementation(() => new Promise(resolve => { resolveRegion = resolve; }));
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } }, explanation: 'Find an object.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Direction changed.', unmet: [] }));
    const pending = controller.start(input(source));
    await vi.waitFor(() => expect(worker.region).toHaveBeenCalledTimes(1));
    expect(controller.steer('Do a different edit.')).toBe('queued');
    resolveRegion({ regions: [], outcome: { kind: 'alternatives', matchedCount: 0, returnedCount: 0, hasMore: false } });
    await pending;
    expect(controller.getSnapshot()).toMatchObject({ regions: [], phase: 'partial', intentRevision: 1 });
  });

  it('keeps bounded local object overlays visible without sending them to an unshared planner', async () => {
    const { controller, worker, source } = fixture();
    const region = {
      id: 'local-overlay', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: '85b0134ceffc9fbba06039e7645b449c566f4379bd4a1770e1beefeb919e9e8d', maskSha256: 'a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89',
      width: 1, height: 1, provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1,
      score: 0.9, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: 'local-overlay', alpha8Base64: btoa(String.fromCharCode(255)),
    };
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] });
    worker.region = vi.fn().mockResolvedValue({ regions: [region], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } }, explanation: 'Find the subject.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The local object is available.', unmet: [] }));

    await controller.start(input(source));

    expect(controller.getSnapshot().regionPreviews).toEqual([expect.objectContaining({ assetId: 'local-overlay', role: 'region' })]);
    for (const [request] of vi.mocked(worker.propose).mock.calls) {
      expect(request.shareEvidence).toBe(false);
      expect(request.previews).toEqual([]);
      expect(request.regions).toBeUndefined();
    }
  });

  it('mints a local overlay reference for a derived region returned without one', async () => {
    const { controller, worker, source } = fixture();
    const initial = {
      id: 'initial', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: '85b0134ceffc9fbba06039e7645b449c566f4379bd4a1770e1beefeb919e9e8d', maskSha256: 'a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89',
      width: 1, height: 1, provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.9, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(255)),
    };
    const derived = { ...initial, id: 'derived', provenance: 'derived' as const, modelId: 'derived' as const, checkpointSha256: null, score: null, scoreKind: null, parentIds: ['initial'] };
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] });
    worker.region = vi.fn()
      .mockResolvedValueOnce({ regions: [initial], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } })
      .mockResolvedValueOnce({ regions: [derived], outcome: { kind: 'derived', matchedCount: 1, returnedCount: 1, hasMore: false } });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } }, explanation: 'Find the subject.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'region', operation: { kind: 'derive', operation: 'invert', regionIds: ['initial'] }, explanation: 'Derive the background.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The derived region is ready.', unmet: [] }));

    await controller.start(input(source));

    expect(controller.getSnapshot().regions).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'derived', overlayPreviewId: 'derived' })]));
    expect(controller.getSnapshot().regionPreviews).toEqual(expect.arrayContaining([expect.objectContaining({ assetId: 'derived', role: 'region' })]));
  });

  it('treats a valid no-match segmentation result as planner feedback instead of a worker failure', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] });
    worker.region = vi.fn().mockResolvedValue({ regions: [], outcome: { kind: 'instances', matchedCount: 0, returnedCount: 0, hasMore: false } });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } }, explanation: 'Find every subject.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'No matching object was found.', unmet: ['Object selection'] }));

    await controller.start({ ...input(source), sharePreviews: true });

    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', candidates: [] });
    expect(controller.getSnapshot().journal).toEqual(expect.arrayContaining([expect.objectContaining({ event: 'observation', summary: 'No object instances matched the requested prompt.' })]));
    expect(vi.mocked(worker.propose).mock.calls[1]![0].feedback).toContain('No object instances matched the requested prompt.');
  });

  it('keeps a rejected candidate as evidence and repairs after an independent critic response', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'first', explanation: 'First attempt.', requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'revise', summary: 'The first result is too blue.\r\nReduce blue.', issues: ['Reduce blue.'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'second', explanation: 'Repair the color balance.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'The correction is balanced.', issues: [] }));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([10, 20, 240, 255]), report: { summary: 'Blue candidate.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([40, 30, 20, 255]), report: { summary: 'Balanced candidate.', measurements: {} } });

    await controller.start({ ...input(source), sharePreviews: true });
    const state = controller.getSnapshot();
    expect(state.phase).toBe('ready');
    expect(state.candidates.map((candidate) => candidate.review)).toEqual(['revise', 'accepted']);
    expect(state.experiments).toBe(2);
    expect(state.modelCalls).toBe(4);
    expect(state.noProgressStreak).toBe(0);
    expect(vi.mocked(worker.propose).mock.calls[2]![0]).toMatchObject({
      role: 'planner',
      previews: expect.arrayContaining([expect.objectContaining({ role: 'candidate' })]),
    });
    expect(vi.mocked(worker.propose).mock.calls[2]![0].feedback).toContain('#1 candidate-1 [BEST #1] experiment base=source');
    expect(vi.mocked(worker.propose).mock.calls[2]![0].feedback.split('\n').find(line => line.startsWith('#1 candidate-1'))).toBe('#1 candidate-1 [BEST #1] experiment base=source changed=1px crit=revise — The first result is too blue. Reduce blue.');
    expect(vi.mocked(worker.propose).mock.calls[2]![0].journal).toEqual([expect.objectContaining({ candidateId: 'candidate-1', stage: 'review' })]);
    expect(vi.mocked(worker.propose).mock.calls[2]![0].observations).toEqual(expect.arrayContaining([expect.objectContaining({ report: expect.objectContaining({ summary: 'Blue candidate.' }) })]));
  });

  it('counts rejected model attempts until an accepted verdict resets the history', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'one', explanation: 'One.', requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'revise', summary: 'Revise one.', issues: [] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'two', explanation: 'Two.', requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'reject', summary: 'Reject two.', issues: [] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stop.', unmet: [] }));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([11, 20, 30, 255]), report: { summary: 'One.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([12, 20, 30, 255]), report: { summary: 'Two.', measurements: {} } });

    await controller.start({ ...input(source), sharePreviews: true });
    expect(controller.getSnapshot()).toMatchObject({ noProgressStreak: 2, attempts: [expect.objectContaining({ verdict: 'revise', requirementIds: ['req-1'] }), expect.objectContaining({ verdict: 'rejected', requirementIds: ['req-1'] })] });
  });

  it('pauses for clarification without resetting the task budget', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'question', question: 'Should the background remain unchanged?', options: ['Yes', 'No'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'I need a source reference before continuing.', unmet: ['Reference image'] }));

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
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'bad-mask', explanation: 'Try the edit.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'No mask-safe result was found.', unmet: ['Mask-safe candidate'] }));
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
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'candidate', explanation: 'Return a candidate.' }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([30, 40, 50, 255]), report: { summary: 'Candidate.', measurements: {} } });
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement', binding: input(source).binding, sourceKey: null });

    await controller.start(input(source));
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', selectedCandidateId: 'candidate-1', candidates: [expect.objectContaining({ review: 'unreviewed', hardChecks: 'passed' })] });
    expect(worker.propose).toHaveBeenCalledTimes(1);
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
  });

  it('admits one bounded inspection and charges its continuation to the model-call budget', async () => {
    const { controller, worker, source } = fixture();
    const wideSource = { ...source, ...pixels([10, 20, 30, 255, 11, 21, 31, 255, 12, 22, 32, 255, 13, 23, 33, 255], 4, 1) };
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 1, y: 0, width: 1, height: 1 } }] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'No candidate.', unmet: ['Candidate'] }));

    await controller.start({ ...input(wideSource), sharePreviews: true });
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', inspections: 1, modelCalls: 2 });
    expect(vi.mocked(worker.propose).mock.calls[1]![0].previews).toEqual(expect.arrayContaining([expect.objectContaining({ assetId: 'source', crop: { x: 1, y: 0, width: 1, height: 1, sourceWidth: 4, sourceHeight: 1 } })]));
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
    let release: (proposal: import('@/lib/automation/generalImage/types').GeneralImageProposal) => void = () => { throw new Error('Planner promise was not created.'); };
    vi.mocked(worker.propose).mockImplementation(generalImageTestImplementation(() => new Promise((resolve) => { release = resolve; })));
    const pending = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    controller.stop();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [] });
    expect(worker.cancel).toHaveBeenCalledWith('task-1');
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'current-code', explanation: 'New task method.' }))
      .mockImplementation(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Continue later.', unmet: [] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'observation', report: { summary: 'Local finding.', measurements: {} } });
    await controller.start({ ...input(source), goal: 'Start a fresh task.' });
    expect(vi.mocked(worker.propose).mock.calls[1]![0].previousProgram).toBeNull();
    release({ kind: 'experiment', program: 'late', explanation: 'Late result.' });
    await pending;
    await controller.correct('Continue the current method.');
    expect(vi.mocked(worker.propose).mock.calls.at(-1)![0].previousProgram).toBe('current-code');
    controller.dispose();
  });

  it('claims Stop once and retains the first end time and pending planner reservation', async () => {
    const { controller: unused, worker, canvas, source } = fixture();
    unused.dispose();
    let clock = 100;
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => clock,
      createTaskId: () => 'task-1',
      createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    let release!: (proposal: import('@/lib/automation/generalImage/types').GeneralImageProposal) => void;
    vi.mocked(worker.propose).mockImplementation(generalImageTestImplementation(() => new Promise(resolve => { release = resolve; })));
    const pending = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    clock = 200;
    controller.stop();
    const first = controller.getSnapshot();
    clock = 300;
    controller.stop();
    await Promise.resolve();
    controller.stop();
    const repeated = controller.getSnapshot();
    expect(worker.cancel).toHaveBeenCalledTimes(1);
    expect(repeated.journal.filter(entry => entry.event === 'stop')).toHaveLength(1);
    expect(repeated.tasks).toHaveLength(1);
    expect(repeated.tasks[0]?.endedAt).toBe(first.tasks[0]?.endedAt);
    expect(repeated.tasks[0]?.endedAt).toBe(200);
    expect(repeated.modelCostMicros).toBe(21_000);
    release({ kind: 'experiment', program: 'late', explanation: 'Late result.' });
    await pending;
    expect(worker.experiment).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', modelCostMicros: 21_000, modelReceipts: [], candidates: [] });
    controller.dispose();
  });

  it.each(['cleanup', 'retire'] as const)('completes Stop when an observer throws during %s notification', async failurePoint => {
    const { controller, worker, source } = fixture();
    let release!: (proposal: import('@/lib/automation/generalImage/types').GeneralImageProposal) => void;
    vi.mocked(worker.propose).mockImplementationOnce(generalImageTestImplementation(() => new Promise(resolve => { release = resolve; })));
    const pending = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    let thrown = false;
    const unsubscribe = controller.subscribe(() => {
      if (!thrown && (failurePoint === 'cleanup' || controller.getSnapshot().activeRequest?.kind === 'retire')) {
        thrown = true;
        throw new Error('observer failed');
      }
    });
    expect(() => controller.stop()).not.toThrow();
    expect(thrown).toBe(true);
    const stopped = controller.getSnapshot();
    expect(stopped.phase).toBe('stopped');
    expect(stopped.journal.filter(entry => entry.event === 'stop')).toHaveLength(1);
    expect(stopped.tasks).toHaveLength(1);
    expect(stopped.modelCostMicros).toBe(21_000);
    expect(worker.cancel).toHaveBeenCalledTimes(1);
    controller.stop();
    expect(controller.getSnapshot().tasks[0]?.endedAt).toBe(stopped.tasks[0]?.endedAt);
    expect(worker.cancel).toHaveBeenCalledTimes(1);
    release({ kind: 'experiment', program: 'late', explanation: 'Late result.' });
    await pending;
    expect(worker.experiment).not.toHaveBeenCalled();
    unsubscribe();
    await controller.start(input(source));
    expect(worker.status).toHaveBeenCalledTimes(2);
    controller.dispose();
  });

  it.each(['planning', 'worker-status'] as const)('does not dispatch worker status when Stop fires during %s notification', async notification => {
    const { controller, worker, source } = fixture();
    controller.subscribe(() => {
      const snapshot = controller.getSnapshot();
      if (notification === 'planning' ? snapshot.phase === 'planning' : snapshot.activeRequest?.kind === 'worker-status') controller.stop();
    });
    await controller.start(input(source));
    expect(worker.status).not.toHaveBeenCalled();
    expect(worker.propose).not.toHaveBeenCalled();
    expect(worker.cancel).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().phase).toBe('stopped');
    controller.dispose();
  });

  it.each([1, 2, 3] as const)('does not continue an admitted correction after Stop during intent notification %i', async stopAt => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Ready.', unmet: [] }));
    await controller.start(input(source));
    let stopped = false;
    let notifications = 0;
    const unsubscribe = controller.subscribe(() => {
      notifications += 1;
      if (!stopped && notifications === stopAt) { stopped = true; controller.stop(); }
    });
    await controller.correct('Keep the original background.');
    expect(stopped).toBe(true);
    expect(worker.status).toHaveBeenCalledTimes(1);
    expect(worker.propose).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', intentRevision: stopAt === 3 ? 1 : 0 });
    expect(controller.getSnapshot().journal.filter(entry => entry.event === 'stop')).toHaveLength(1);
    expect(controller.getSnapshot().journal.some(entry => entry.summary.includes('Correction received'))).toBe(false);
    unsubscribe();
    controller.dispose();
  });

  it('does not journal a direction as waiting after Stop from its notification', async () => {
    const { controller, worker, source } = fixture();
    let release!: (proposal: import('@/lib/automation/generalImage/types').GeneralImageProposal) => void;
    vi.mocked(worker.propose).mockImplementation(generalImageTestImplementation(() => new Promise(resolve => { release = resolve; })));
    const pending = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    let stopped = false;
    const unsubscribe = controller.subscribe(() => {
      if (!stopped && controller.getSnapshot().pendingDirection !== null) { stopped = true; controller.stop(); }
    });
    expect(controller.steer('Keep the background.')).toBe('queued');
    expect(stopped).toBe(true);
    const journal = controller.getSnapshot().journal;
    expect(journal.filter(entry => entry.event === 'stop')).toHaveLength(1);
    expect(journal.some(entry => entry.event === 'direction-queued')).toBe(false);
    release({ kind: 'experiment', program: 'late', explanation: 'Late result.' });
    await pending;
    expect(worker.experiment).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', modelCostMicros: 21_000 });
    unsubscribe();
    controller.dispose();
  });

  it('does not admit a successor from a synchronous Stop cleanup notification', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Ready.', unmet: [] }));
    await controller.start(input(source));
    expect(controller.getSnapshot().phase).toBe('partial');
    let attempted = false;
    const attempts: Promise<unknown>[] = [];
    const unsubscribe = controller.subscribe(() => {
      if (!attempted && controller.getSnapshot().phase === 'partial') {
        attempted = true;
        attempts.push(controller.correct('Start a new correction.'));
        attempts.push(controller.start({ ...input(source), goal: 'Start another task.' }));
        attempts.push(controller.continueAssignment(null));
      }
    });
    controller.stop();
    await Promise.all(attempts);
    expect(attempted).toBe(true);
    expect(worker.status).toHaveBeenCalledTimes(1);
    expect(worker.propose).toHaveBeenCalledTimes(1);
    expect(canvas.capture).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', goal: input(source).goal, intentRevision: 0 });
    unsubscribe();
    controller.dispose();
  });

  it('does not dispatch an image-service call when the remaining allowance is below its disclosed ceiling', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { executionRevision: 'fixture-image-v1', provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10 } });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Improve the shadows.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Use image editing.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The allowance is too small.', unmet: ['Image-service allowance'] }));

    await controller.start({ ...input(source), maxImageCostMicros: 9 , maxModelCostMicros: 5_000_000});
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', imageCostMicros: 0 });
  });

  it.each(['sent', 'notSent'] as const)('blocks a billing failure, keeps local work available, and accounts for %s dispatch', async dispatch => {
    const { controller, worker, source } = fixture();
    const descriptor = { provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10, executionRevision: 'fixture-image-v1' };
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: descriptor });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Improve shadows.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Use image editing.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'local', explanation: 'Use local editing.' }));
    vi.mocked(worker.imageEdit).mockRejectedValue(new GeneralImageImageServiceError('billing', dispatch));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([40, 50, 60, 255]), report: { summary: 'Local.', measurements: {} } });
    await controller.start({ ...input(source), maxImageCostMicros: 20 });
    expect(worker.imageEdit).toHaveBeenCalledOnce();
    expect(worker.experiment).toHaveBeenCalledOnce();
    expect(vi.mocked(worker.propose).mock.calls[1]![0]).toMatchObject({ imageServicesAllowed: false, imageService: descriptor });
    expect(controller.getSnapshot().imageCostMicros).toBe(dispatch === 'sent' ? 10 : 0);
    controller.dispose();
  });

  it('does not release a stale not-sent result after the task direction changes', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10, executionRevision: 'fixture-image-v1' } });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Improve shadows.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Use image editing.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Direction changed.', unmet: [] }));
    let reject!: (error: Error) => void;
    vi.mocked(worker.imageEdit).mockImplementation(() => new Promise((_resolve, fail) => { reject = fail; }));
    const started = controller.start({ ...input(source), maxImageCostMicros: 20 });
    await vi.waitFor(() => expect(worker.imageEdit).toHaveBeenCalledOnce());
    expect(controller.steer('Use a different treatment.')).toBe('queued');
    reject(new GeneralImageImageServiceError('rate', 'notSent'));
    await started;
    expect(controller.getSnapshot().imageCostMicros).toBe(10);
    controller.dispose();
  });

  it('keeps the pinned image recipient while a temporary outage allows local correction', async () => {
    const { controller, worker, source } = fixture();
    const descriptor = { provider: 'gemini', model: 'image-model', maxCostMicrosPerCall: 10, executionRevision: 'fixture-image-v1' };
    const baseStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY };
    vi.mocked(worker.status).mockResolvedValueOnce({ ...baseStatus, imageService: descriptor }).mockResolvedValueOnce({ ...baseStatus, imageService: null });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'first', explanation: 'Local edit.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Good.', issues: [] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, generalImageTestReconciliation(request)))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'correct', explanation: 'Local correction.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Corrected.', issues: [] }));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([40, 50, 60, 255]), report: { summary: 'First.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([70, 80, 90, 255]), report: { summary: 'Corrected.', measurements: {} } });
    await controller.start({ ...input(source), sharePreviews: true, maxImageCostMicros: 20 });
    expect(controller.getSnapshot().phase).toBe('ready');
    await controller.correct('Make it a little warmer.');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', experiments: 2 });
    expect(vi.mocked(worker.propose).mock.calls[2]![0]).toMatchObject({ imageService: descriptor, imageServicesAllowed: false });
    expect(worker.imageEdit).not.toHaveBeenCalled();
    controller.dispose();
  });

  it('rejects a different available image recipient after the assignment starts', async () => {
    const { controller, worker, source } = fixture();
    const baseStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY };
    vi.mocked(worker.status).mockResolvedValueOnce({ ...baseStatus, imageService: { executionRevision: 'fixture-image-v1', provider: 'gemini', model: 'original', maxCostMicrosPerCall: 10 } }).mockResolvedValueOnce({ ...baseStatus, imageService: { executionRevision: 'fixture-image-v1', provider: 'gemini', model: 'changed', maxCostMicrosPerCall: 10 } });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'first', explanation: 'Local edit.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Good.', issues: [] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([40, 50, 60, 255]), report: { summary: 'First.', measurements: {} } });
    await controller.start({ ...input(source), sharePreviews: true, maxImageCostMicros: 20 });
    await controller.correct('Make it a little warmer.');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', notice: { kind: 'worker-changed' } });
    expect(worker.propose).toHaveBeenCalledTimes(2);
    controller.dispose();
  });

  it('passes the region masks an experiment names through to the worker', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'ground it', explanation: 'Shadow under the product.', maskRegionIds: ['region_1_1', 'region_2_1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Accepted.', issues: [] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([70, 80, 90, 255]), report: { summary: 'Grounded.', measurements: {} } });
    await controller.start({ ...input(source), sharePreviews: true });
    expect(vi.mocked(worker.experiment).mock.calls[0]![0]).toMatchObject({ maskRegionIds: ['region_1_1', 'region_2_1'] });
    expect(vi.mocked(worker.experiment).mock.calls[0]![0]).not.toHaveProperty('targetRegionId');
    controller.dispose();
  });

  it('stops after one paid image-service draft when the critic returns revise instead of chaining an automatic repair loop', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true }, imageService: { executionRevision: 'fixture-image-v1', provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10 } });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Repair the logo area.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Use the admitted image service.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'revise', summary: 'Use the service result as a basis for a local repair.', issues: [] }));
    vi.mocked(worker.imageEdit).mockResolvedValue({ pixels: pixels([40, 50, 60, 255]), summary: 'Service result.', measurements: {}, chargedMicros: 10, costStatus: 'upper-bound' });

    await controller.start({ ...input(source), sharePreviews: true, maxImageCostMicros: 10 , maxModelCostMicros: 5_000_000});
    expect(vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'critic').map(([request]) => request.routing)).toEqual([{ route: 'expert-critic', reason: 'generative-review' }]);
    expect(vi.mocked(worker.propose).mock.calls[0]![0].imageService).toEqual({ provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10, executionRevision: 'fixture-image-v1' });
    expect(vi.mocked(worker.imageEdit).mock.calls[0]![0].imageService).toEqual({ provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10, executionRevision: 'fixture-image-v1' });
    expect(vi.mocked(worker.propose).mock.calls[1]![0].browserCompositionEvidence).toBeUndefined();
    expect(worker.experiment).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', selectedCandidateId: 'candidate-1' });
    controller.dispose();
  });

  it.each([true, false])('returns a fixed diagnostic and prior method to the same planner with visual sharing %s', async (sharePreviews) => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'inspect pixels', explanation: 'Inspect the supplied pixels.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'No candidate was produced.', unmet: ['Candidate'] }));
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
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program, explanation: 'Inspect the input.' }))
      .mockImplementation(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Need another direction.', unmet: [] }));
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
    await vi.advanceTimersByTimeAsync(GENERAL_IMAGE_LIMITS.taskTimeoutMs);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'expired', summary: 'The task time limit was reached.' });
    expect(worker.cancel).toHaveBeenCalledWith('task-1');
    resolveStatus({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null });
    await pending;
    vi.useRealTimers();
  });

  it('keeps the original deadline while a clarification answer starts a new planner turn', async () => {
    vi.useFakeTimers();
    const { controller, worker, source } = fixture();
    let release: (proposal: import('@/lib/automation/generalImage/types').GeneralImageProposal) => void = () => { throw new Error('Planner promise was not created.'); };
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'question', question: 'Keep the existing shadows?', options: ['Yes', 'No'] }))
      .mockImplementationOnce(generalImageTestImplementation(() => new Promise((resolve) => { release = resolve; })));
    await controller.start(input(source));
    const deadlineAt = controller.getSnapshot().deadlineAt;
    await vi.advanceTimersByTimeAsync(GENERAL_IMAGE_LIMITS.taskTimeoutMs - GENERAL_IMAGE_DEADLINE_RESERVE_MS - 1_000);
    const pending = controller.answer('Yes.');
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getSnapshot().deadlineAt).toBe(deadlineAt);
    expect(worker.propose).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(GENERAL_IMAGE_DEADLINE_RESERVE_MS + 1_000);
    expect(controller.getSnapshot().phase).toBe('expired');
    expect(worker.cancel).toHaveBeenCalledWith('task-1');
    release({ kind: 'finish', outcome: 'partial', summary: 'Late.', unmet: [] });
    await pending;
    expect(controller.getSnapshot().phase).toBe('expired');
    expect(worker.propose).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('keeps the original deadline while a correction starts a new planner turn', async () => {
    vi.useFakeTimers();
    const { controller, worker, source } = fixture();
    let release: (proposal: import('@/lib/automation/generalImage/types').GeneralImageProposal) => void = () => { throw new Error('Planner promise was not created.'); };
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Need a refinement.', unmet: ['Refinement'] }))
      .mockImplementationOnce(generalImageTestImplementation(() => new Promise((resolve) => { release = resolve; })));
    await controller.start(input(source));
    const deadlineAt = controller.getSnapshot().deadlineAt;
    await vi.advanceTimersByTimeAsync(GENERAL_IMAGE_LIMITS.taskTimeoutMs - GENERAL_IMAGE_DEADLINE_RESERVE_MS - 1_000);
    const pending = controller.correct('Make the highlights softer.');
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(2));
    expect(controller.getSnapshot().deadlineAt).toBe(deadlineAt);
    await vi.advanceTimersByTimeAsync(deadlineAt! - Date.now());
    expect(controller.getSnapshot().phase).toBe('expired');
    expect(worker.cancel).toHaveBeenCalledWith('task-1');
    release({ kind: 'finish', outcome: 'partial', summary: 'Late.', unmet: [] });
    await pending;
    expect(controller.getSnapshot().phase).toBe('expired');
    expect(worker.propose).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('settles an expired clarification without starting another worker turn', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-25T00:00:00.000Z'));
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'question', question: 'Preserve the background?', options: ['Yes', 'No'] }));
    await controller.start(input(source));
    vi.setSystemTime(new Date(Date.parse('2026-10-25T00:00:00.000Z') + GENERAL_IMAGE_LIMITS.taskTimeoutMs));
    await controller.answer('Yes.');
    expect(controller.getSnapshot().phase).toBe('expired');
    expect(worker.status).toHaveBeenCalledTimes(1);
    expect(worker.propose).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('settles an expired correction without starting another worker turn', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-25T00:00:00.000Z'));
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Need a refinement.', unmet: ['Refinement'] }));
    await controller.start(input(source));
    vi.setSystemTime(new Date(Date.parse('2026-10-25T00:00:00.000Z') + GENERAL_IMAGE_LIMITS.taskTimeoutMs));
    await controller.correct('Make the highlights softer.');
    expect(controller.getSnapshot().phase).toBe('expired');
    expect(worker.status).toHaveBeenCalledTimes(1);
    expect(worker.propose).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('allows only the first Keep while publication is pending', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'candidate', explanation: 'Make a correction.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Accepted.', issues: [] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([30, 40, 50, 255]), report: { summary: 'Candidate.', measurements: {} } });
    let release: (result: Awaited<ReturnType<GeneralImageCanvasPort['publish']>>) => void = () => { throw new Error('Publication promise was not created.'); };
    vi.mocked(canvas.publish).mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    await controller.start({ ...input(source), sharePreviews: true });
    const first = controller.keep();
    await expect(controller.keep()).resolves.toEqual({ status: 'invalid' });
    await vi.waitFor(() => expect(canvas.publish).toHaveBeenCalledTimes(1));
    release({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement', binding: input(source).binding, sourceKey: null });
    await expect(first).resolves.toMatchObject({ status: 'published' });
    expect(canvas.publish).toHaveBeenCalledTimes(1);
  });

  it('records a proved publication when Stop wins the visible-phase race', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.', requirementIds: ['req-1'] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([31, 20, 30, 255]), report: { summary: 'Changed.', measurements: {} } });
    let release: (result: Awaited<ReturnType<GeneralImageCanvasPort['publish']>>) => void = () => { throw new Error('Publication was not requested.'); };
    vi.mocked(canvas.publish).mockImplementation(() => new Promise(resolve => { release = resolve; }));
    await controller.start(input(source)); const pending = controller.keep('human');
    await vi.waitFor(() => expect(canvas.publish).toHaveBeenCalledTimes(1)); controller.stop();
    release({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'overlay', binding: input(source).binding, sourceKey: null });
    await expect(pending).resolves.toMatchObject({ status: 'published' });
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', steps: [expect.objectContaining({ historyEntryId: 'history-1' })] });
  });

  it('keeps an attributed step and continues from one freshly captured task source', async () => {
    const { controller, worker, canvas, source } = fixture();
    const first = pixels([30, 40, 50, 255]);
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'plan', requirements: ['Warm the photo.', 'Preserve the background.'], summary: 'Two steps.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'warm', explanation: 'Warm it.', requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Warmth is complete.', issues: [], metRequirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Await the next step.', unmet: ['req-2'] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: first, report: { summary: 'Warm.', measurements: {} } });
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'overlay', binding: input(source).binding, sourceKey: 'published-1' });
    await controller.start({ ...input(source), sharePreviews: true });
    await controller.keep();
    vi.mocked(canvas.capture).mockResolvedValue({ binding: { documentId: 'doc-1', revision: 3, generation: 4 }, asset: { ...source, ...first }, sourceKey: 'published-1' });
    await controller.continueAssignment('Keep the shadows soft.');
    expect(controller.getSnapshot()).toMatchObject({ step: 2, phase: 'partial', steps: [expect.objectContaining({ requirementIds: ['req-1'], form: 'overlay' })] });
    expect(vi.mocked(worker.propose).mock.calls.at(-1)![0]).toMatchObject({ role: 'planner', step: 2, previousProgram: 'warm', userDirections: ['Keep the shadows soft.'] });
    expect(vi.mocked(worker.propose).mock.calls.at(-1)![0].requirements).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'req-1', status: 'kept' })]));
  });

  it('refuses a no-op candidate without minting an empty publication', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'noop', explanation: 'Inspect.', requirementIds: ['req-1'] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([10, 20, 30, 255]), report: { summary: 'Unchanged.', measurements: {} } });
    await controller.start(input(source));
    await expect(controller.keep('human')).resolves.toEqual({ status: 'invalid' });
    expect(canvas.publish).not.toHaveBeenCalled();
    expect(controller.getSnapshot().summary).toContain('no changes');
  });

  it('keeps an uncertain publication latched across Stop and Continue', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.', requirementIds: ['req-1'] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([11, 20, 30, 255]), report: { summary: 'Changed.', measurements: {} } });
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'uncertain' });
    await controller.start(input(source));
    await expect(controller.keep('human')).resolves.toEqual({ status: 'uncertain' });
    controller.stop();
    await controller.continueAssignment(null);
    expect(canvas.capture).not.toHaveBeenCalled();
  });

  it('does not continue when the paired worker identity changes', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.', requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stopped.', unmet: [] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([12, 20, 30, 255]), report: { summary: 'Changed.', measurements: {} } });
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'overlay', binding: input(source).binding, sourceKey: null });
    await controller.start(input(source)); await controller.keep('human');
    vi.mocked(canvas.capture).mockResolvedValue({ binding: { documentId: 'doc-1', revision: 3, generation: 4 }, asset: { ...source, ...pixels([12, 20, 30, 255]) }, sourceKey: null });
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'other-worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null });
    await controller.continueAssignment(null);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', error: expect.stringContaining('changed') });
  });

  it('claims one continuation capture while concurrent Continue calls race', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.', requirementIds: ['req-1'] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([13, 20, 30, 255]), report: { summary: 'Changed.', measurements: {} } });
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'overlay', binding: input(source).binding, sourceKey: null });
    await controller.start(input(source)); await controller.keep('human');
    let release: (capture: Awaited<ReturnType<GeneralImageCanvasPort['capture']>>) => void = () => { throw new Error('Capture was not requested.'); };
    vi.mocked(canvas.capture).mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const first = controller.continueAssignment(null); const second = controller.continueAssignment(null);
    await vi.waitFor(() => expect(canvas.capture).toHaveBeenCalledTimes(1));
    controller.stop(); release({ binding: { documentId: 'doc-1', revision: 3, generation: 4 }, asset: { ...source, ...pixels([13, 20, 30, 255]) }, sourceKey: null });
    await Promise.all([first, second]);
    expect(worker.propose).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', transitionPending: false });
  });

  it('refuses a changed continuation source when a retained mask makes its meaning unverifiable', async () => {
    const { controller, worker, canvas, source } = fixture();
    const mask = asset('mask', 'mask', [255, 255, 255, 255]);
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.', requirementIds: ['req-1'] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([14, 20, 30, 255]), report: { summary: 'Changed.', measurements: {} } });
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'overlay', binding: input(source, [mask]).binding, sourceKey: 'source-key' });
    await controller.start({ ...input(source, [mask]), areaOrigin: 'person', sourceKey: 'source-key' }); await controller.keep('human');
    vi.mocked(canvas.capture).mockResolvedValue({ binding: { documentId: 'doc-1', revision: 3, generation: 4 }, asset: { ...source, ...pixels([14, 20, 30, 255]) }, sourceKey: 'changed-key' });
    await controller.continueAssignment(null);
    expect(controller.getSnapshot().summary).toContain('protected mask');
    expect(worker.propose).toHaveBeenCalledTimes(1);
  });

  it('carries a retained mask only when the next capture has the fresh post-Keep source key', async () => {
    const { controller, worker, canvas, source } = fixture();
    const mask = asset('mask', 'mask', [255, 255, 255, 255]);
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.', requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Next step.', unmet: [] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([15, 20, 30, 255]), report: { summary: 'Changed.', measurements: {} } });
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'overlay', binding: input(source, [mask]).binding, sourceKey: 'fresh-post-keep' });
    await controller.start({ ...input(source, [mask]), areaOrigin: 'person', sourceKey: 'pre-keep' }); await controller.keep('human');
    vi.mocked(canvas.capture).mockResolvedValue({ binding: { documentId: 'doc-1', revision: 3, generation: 4 }, asset: { ...source, ...pixels([15, 20, 30, 255]) }, sourceKey: 'fresh-post-keep' });
    await controller.continueAssignment(null);
    expect(worker.propose).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot().phase).toBe('partial');
  });

  it('admits only the first requirement plan in one task', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'plan', requirements: ['First requirement.'], summary: 'First plan.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'plan', requirements: ['Replacement requirement.'], summary: 'Second plan.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stopped.', unmet: [] }));
    await controller.start(input(source));
    expect(controller.getSnapshot().requirements).toEqual([expect.objectContaining({ text: 'First requirement.' })]);
    expect(vi.mocked(worker.propose).mock.calls[2]![0].feedback).toContain('Plan already admitted');
  });

  it('counts stopped continuations toward the eight-task assignment ceiling', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.', requirementIds: ['req-1'] }))
      .mockImplementation(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Paused.', unmet: [] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([16, 20, 30, 255]), report: { summary: 'Changed.', measurements: {} } });
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'overlay', binding: input(source).binding, sourceKey: null });
    vi.mocked(canvas.capture).mockResolvedValue({ binding: { documentId: 'doc-1', revision: 3, generation: 4 }, asset: { ...source, ...pixels([16, 20, 30, 255]) }, sourceKey: null });
    await controller.start(input(source)); await controller.keep('human');
    for (let task = 2; task <= 8; task += 1) { await controller.continueAssignment(null); if (task < 8) controller.stop(); }
    expect(controller.getSnapshot()).toMatchObject({ step: 8, canContinue: false });
    await controller.continueAssignment(null);
    expect(canvas.capture).toHaveBeenCalledTimes(7);
  });

  it('does not reuse a lower reported image-service charge as worker-grant capacity', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { executionRevision: 'fixture-image-v1', provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10 } });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'image-edit', prompt: 'First edit.', sourceAssetId: 'source', maskAssetId: null, explanation: 'First.', requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Second edit.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Second.', requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'No grant remains.', unmet: [] }));
    vi.mocked(worker.imageEdit).mockResolvedValue({ pixels: pixels([17, 20, 30, 255]), summary: 'First.', measurements: {}, chargedMicros: 1, costStatus: 'reported' });
    await controller.start({ ...input(source), maxImageCostMicros: 10 , maxModelCostMicros: 5_000_000});
    expect(worker.imageEdit).toHaveBeenCalledTimes(1);
    await controller.correct('Try another service edit.');
    expect(worker.imageEdit).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().imageCostMicros).toBe(1);
  });

  it('waits for the exact stopped task retirement before starting a new worker grant', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockImplementation(generalImageTestImplementation(() => new Promise(() => undefined)));
    let release: () => void = () => { throw new Error('Retirement was not requested.'); };
    vi.mocked(worker.cancel).mockImplementation(() => new Promise(resolve => { release = () => resolve(undefined); }));
    const first = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    controller.stop();
    const second = controller.start({ ...input(source), goal: 'A new task.' });
    expect(worker.status).toHaveBeenCalledTimes(1);
    expect(worker.cancel).toHaveBeenCalledWith('task-1');
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stopped.', unmet: [] }));
    release(); await second;
    expect(worker.status).toHaveBeenCalledTimes(2);
    controller.stop();
    expect(worker.cancel).toHaveBeenCalledTimes(2);
    void first;
  });

  it('blocks a new assignment when the stopped task retirement fails', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockImplementation(generalImageTestImplementation(() => new Promise(() => undefined)));
    vi.mocked(worker.cancel).mockRejectedValue(new Error('cancel failed'));
    void controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    controller.stop();
    await vi.waitFor(() => expect(worker.cancel).toHaveBeenCalledTimes(1));
    await Promise.resolve(); await Promise.resolve();
    await controller.start({ ...input(source), goal: 'Blocked successor.' });
    expect(worker.status).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', error: expect.stringContaining('could not be retired') });
  });

  it('does not publish when candidate hashing is unavailable', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.', requirementIds: ['req-1'] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([18, 20, 30, 255]), report: { summary: 'Changed.', measurements: {} } });
    await controller.start(input(source));
    const originalCrypto = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined });
    try { await expect(controller.keep('human')).resolves.toEqual({ status: 'failed' }); }
    finally { Object.defineProperty(globalThis, 'crypto', { configurable: true, value: originalCrypto }); }
    expect(canvas.publish).not.toHaveBeenCalled();
  });

  it('keeps a proven publication when preview creation throws synchronously', async () => {
    const source = asset('source', 'source');
    const worker: GeneralImageWorkerPort = {
      status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null }),
      propose: vi.fn().mockImplementation(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' })),
      experiment: vi.fn().mockResolvedValue({ kind: 'candidate', pixels: pixels([40, 20, 30, 255]), report: { summary: 'Candidate.', measurements: {} } }),
      imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn().mockResolvedValue({ status: 'published', historyEntryId: 'history', layerId: 'layer', form: 'overlay', binding: input(source).binding, sourceKey: null }) };
    const controller = createGeneralImageTaskController(worker, canvas, { createPreview: () => { throw new Error('preview unavailable'); } });

    await controller.start(input(source));
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
    expect(controller.getSnapshot().steps[0]?.previewDataUrl).toBeNull();
    expect(canvas.publish).toHaveBeenCalledTimes(1);
  });
  it('revokes a Start awaiting retirement when Stop arrives and excludes a concurrent Start', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Ready for another task.', unmet: [] }));
    await controller.start(input(source));
    let release!: () => void;
    vi.mocked(worker.cancel).mockImplementation(() => new Promise(resolve => { release = () => resolve(undefined); }));
    controller.stop();
    const pending = controller.start({ ...input(source), goal: 'Successor.' });
    await controller.start({ ...input(source), goal: 'Concurrent successor.' });
    await vi.waitFor(() => expect(worker.cancel).toHaveBeenCalledTimes(1));
    expect(controller.getSnapshot().transitionPending).toBe(true);
    controller.stop(); release(); await pending;
    expect(worker.status).toHaveBeenCalledTimes(1);
    expect(worker.propose).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', transitionPending: false, goal: input(source).goal });
  });

  it('never refunds an unknown old image-service reservation after a fresh continuation', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { executionRevision: 'fixture-image-v1', provider: 'image', model: 'image', maxCostMicrosPerCall: 60 } });
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Edit.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Edit.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Allowance retained.', unmet: [] }));
    let release!: (result: Awaited<ReturnType<GeneralImageWorkerPort['imageEdit']>>) => void;
    vi.mocked(worker.imageEdit).mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const pending = controller.start({ ...input(source), maxImageCostMicros: 100 , maxModelCostMicros: 5_000_000});
    await vi.waitFor(() => expect(worker.imageEdit).toHaveBeenCalledTimes(1));
    controller.stop();
    vi.mocked(canvas.capture).mockResolvedValue({ binding: input(source).binding, asset: source, sourceKey: null });
    await controller.continueAssignment(null);
    const continued = controller.getSnapshot();
    expect(continued).toMatchObject({ step: 2, imageCostMicros: 60 });
    expect(vi.mocked(worker.propose).mock.calls.at(-1)![0]).toMatchObject({ maxImageCostMicros: 40, imageServicesAllowed: false });
    release({ pixels: pixels([60, 20, 30, 255]), summary: 'Late charge.', measurements: {}, chargedMicros: 1, costStatus: 'reported' });
    await pending;
    const settled = controller.getSnapshot();
    expect(settled).toMatchObject({ step: continued.step, imageCostMicros: continued.imageCostMicros, phase: continued.phase });
    expect(settled.tasks[0]).toMatchObject({ taskId: 'task-1', lateResultsIgnored: continued.tasks[0]!.lateResultsIgnored + 1 });
  });

  it.each(['resolve', 'reject'] as const)('cancels Keep during digest preparation before a late %s', async settlement => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([20, 30, 40, 255]), report: { summary: 'Candidate.', measurements: {} } });
    await controller.start(input(source));
    let release!: (buffer: ArrayBuffer) => void;
    let reject!: (reason: Error) => void;
    const digest = vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementation(() => new Promise((resolve, rejectDigest) => { release = resolve; reject = rejectDigest; }));
    try {
      const pending = controller.keep('human');
      expect(digest).toHaveBeenCalledTimes(1);
      controller.stop();
      await controller.start({ ...input(source), goal: 'Cannot replace unsettled Keep.' });
      if (settlement === 'resolve') release(new Uint8Array(32).buffer); else reject(new Error('Digest unavailable.'));
      await expect(pending).resolves.toEqual({ status: 'cancelled' });
      expect(canvas.publish).not.toHaveBeenCalled();
      expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', transitionPending: false, goal: input(source).goal });
    } finally { digest.mockRestore(); }
  });

  it('reopens foreign-source completion and retains the historical kept receipt', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.', requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'question', question: 'What next?', options: [] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([40, 20, 30, 255]), report: { summary: 'Candidate.', measurements: {} } });
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', binding: input(source).binding, sourceKey: 'published', form: 'overlay', layerId: 'layer', historyEntryId: 'history' });
    await controller.start(input(source)); await controller.keep('human');
    vi.mocked(canvas.capture).mockResolvedValue({ binding: input(source).binding, asset: source, sourceKey: 'foreign-edit' });
    await controller.continueAssignment(null);
    expect(controller.getSnapshot().requirements[0]).toMatchObject({ status: 'open', step: null, basis: null });
    expect(controller.getSnapshot().steps).toHaveLength(1);
  });

  it('permits explicit human Keep for an accepted candidate made stale by a later direction', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.', requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Accepted.', issues: [], metRequirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, generalImageTestReconciliation(request)))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Direction needs a new review.', unmet: [] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([40, 20, 30, 255]), report: { summary: 'Candidate.', measurements: {} } });
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', binding: input(source).binding, sourceKey: null, form: 'overlay', layerId: 'layer', historyEntryId: 'history' });

    await controller.start({ ...input(source), sharePreviews: true });
    expect(controller.steer('Use a softer result.')).toBe('started');
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('partial'));
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
  });

  it('exposes a continuation-refused notice when the captured document changes', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }));
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([40, 20, 30, 255]), report: { summary: 'Candidate.', measurements: {} } });
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', binding: input(source).binding, sourceKey: null, form: 'overlay', layerId: 'layer', historyEntryId: 'history' });
    await controller.start(input(source));
    await controller.keep('human');
    vi.mocked(canvas.capture).mockResolvedValue({ binding: { documentId: 'doc-2', revision: 3, generation: 4 }, asset: source, sourceKey: null });

    await controller.continueAssignment(null);
    expect(controller.getSnapshot().notice).toMatchObject({ kind: 'continuation-refused', text: expect.stringContaining('different document') });
  });

  it('does not rewrite a published task summary when Stop cancels its successor capture', async () => {
    const { controller, worker, canvas, source } = fixture();
    const capture = new Promise<Awaited<ReturnType<GeneralImageCanvasPort['capture']>>>(() => undefined);
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }));
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([40, 20, 30, 255]), report: { summary: 'Candidate.', measurements: {} } });
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', binding: input(source).binding, sourceKey: null, form: 'overlay', layerId: 'layer', historyEntryId: 'history' });
    vi.mocked(canvas.capture).mockImplementationOnce(() => capture);
    await controller.start(input(source));
    await controller.keep('human');
    const published = controller.getSnapshot().tasks[0]!;

    void controller.continueAssignment(null);
    await vi.waitFor(() => expect(canvas.capture).toHaveBeenCalledTimes(1));
    controller.stop();
    expect(controller.getSnapshot().tasks[0]).toEqual(published);
  });

  it('preserves a stopped task end time when Stop cancels its deferred successor capture', async () => {
    let clock = 0;
    const source = asset('source', 'source');
    const worker: GeneralImageWorkerPort = { status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null }), propose: vi.fn().mockImplementation(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Paused.', unmet: [] })), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined) };
    const capture = new Promise<Awaited<ReturnType<GeneralImageCanvasPort['capture']>>>(() => undefined);
    const canvas: GeneralImageCanvasPort = { capture: vi.fn().mockImplementation(() => capture), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, { now: () => clock, createTaskId: (() => { let id = 0; return () => `task-${++id}`; })() });
    await controller.start(input(source));
    clock = 10;
    controller.stop();
    const stopped = controller.getSnapshot().tasks[0]!;
    void controller.continueAssignment(null);
    await vi.waitFor(() => expect(canvas.capture).toHaveBeenCalledTimes(1));
    clock = 30;
    controller.stop();

    expect(controller.getSnapshot().tasks[0]).toEqual(stopped);
  });

  it('derives selected-candidate claims without default attribution and revokes rejected regressions', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'plan', requirements: ['Keep A.', 'Improve B.'], summary: 'Two requirements.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'a', explanation: 'A.', requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'A met.', issues: [], metRequirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, generalImageTestReconciliation(request)))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'b', explanation: 'B.', requirementIds: ['req-2'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Unattributed review.', issues: [] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, generalImageTestReconciliation(request)))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'complete', summary: 'Reviewed candidate ready.', unmet: [] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([40, 50, 60, 255]), report: { summary: 'Candidate.', measurements: {} } });
    await controller.start({ ...input(source), sharePreviews: true });
    await controller.correct('Try the second candidate.');
    expect(controller.getSnapshot().candidates[1]!.metRequirementIds).toEqual([]);
    expect(controller.getSnapshot().requirements.every(requirement => requirement.status === 'open')).toBe(true);
    controller.selectCandidate('candidate-1');
    expect(controller.getSnapshot().requirements.map(requirement => requirement.status)).toEqual(['open', 'open']);
    await controller.correct('Finish the reviewed candidate.');
    expect(controller.getSnapshot().phase).toBe('partial');
  });

  it('holds at the critic boundary without cancelling the worker and resumes the same task budget', async () => {
    const { controller, worker, source } = fixture();
    let releaseStatus!: (status: Awaited<ReturnType<GeneralImageWorkerPort['status']>>) => void;
    vi.mocked(worker.status).mockImplementationOnce(() => new Promise(resolve => { releaseStatus = resolve; }));
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Accepted.', issues: [] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([30, 20, 10, 255]), report: { summary: 'Candidate.', measurements: {} } });
    const started = controller.start({ ...input(source), sharePreviews: true });
    await vi.waitFor(() => expect(worker.status).toHaveBeenCalledTimes(1));
    controller.setPace('each-candidate');
    releaseStatus({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null });
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-critic', experiments: 1, modelCalls: 1 }));
    expect(worker.cancel).not.toHaveBeenCalled();
    expect(controller.steer('Keep the highlights soft.')).toBe('queued');
    await controller.resume();
    await started;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', modelCalls: 2, holdPoint: null });
    expect(vi.mocked(worker.propose).mock.calls[1]![0].userDirections).toContain('Keep the highlights soft.');
  });

  it('discards a planner response that predates a queued direction before any experiment dispatch', async () => {
    const { controller, worker, source } = fixture();
    let release!: (proposal: import('@/lib/automation/generalImage/types').GeneralImageProposal) => void;
    vi.mocked(worker.propose).mockImplementationOnce(generalImageTestImplementation(() => new Promise(resolve => { release = resolve; })))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Direction recorded.', unmet: [] }));
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    expect(controller.steer('Preserve the background.')).toBe('queued');
    release({ kind: 'experiment', program: 'stale', explanation: 'Old direction.' });
    await started;
    expect(worker.experiment).not.toHaveBeenCalled();
    expect(vi.mocked(worker.propose).mock.calls[1]![0].userDirections).toContain('Preserve the background.');
  });

  it('returns a critic made stale by steering to the planner and delivers the direction once', async () => {
    const { controller, worker, source } = fixture();
    let release!: (proposal: import('@/lib/automation/generalImage/types').GeneralImageProposal) => void;
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }))
      .mockImplementationOnce(generalImageTestImplementation(() => new Promise(resolve => { release = resolve; })))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Direction handled.', unmet: [] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([30, 20, 10, 255]), report: { summary: 'Candidate.', measurements: {} } });
    const started = controller.start({ ...input(source), sharePreviews: true });
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(2));
    expect(controller.steer('Keep the sky unchanged.')).toBe('queued');
    release({ kind: 'critique', verdict: 'accept', summary: 'Old verdict.', issues: [] });
    await started;
    expect(controller.getSnapshot().candidates[0]!.review).toBe('pending');
    expect(vi.mocked(worker.propose).mock.calls[2]![0].userDirections).toEqual(expect.arrayContaining(['Keep the sky unchanged.']));
  });

  it('delivers the latest direction queued during startup status exactly once', async () => {
    const { controller, worker, source } = fixture();
    let releaseStatus!: (status: Awaited<ReturnType<GeneralImageWorkerPort['status']>>) => void;
    vi.mocked(worker.status).mockImplementationOnce(() => new Promise(resolve => { releaseStatus = resolve; }));
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Direction handled.', unmet: [] }));
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.status).toHaveBeenCalledTimes(1));
    expect(controller.steer('First direction.')).toBe('queued');
    expect(controller.steer('Keep the sky unchanged.')).toBe('replaced');
    releaseStatus({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null });
    await started;
    expect(worker.propose).toHaveBeenCalledTimes(1);
    const request = vi.mocked(worker.propose).mock.calls[0]![0];
    expect(request.userDirections).toEqual(['Keep the sky unchanged.']);
    expect(controller.getSnapshot().journal.filter(entry => entry.event === 'direction-delivered')).toHaveLength(1);
    expect(JSON.stringify(request)).not.toContain('ORIGINAL');
    expect(controller.getSnapshot().phase).toBe('partial');
    controller.dispose();
  });

  it.each(['matched', 'source-mismatch', 'recipient-mismatch'] as const)('binds startup original reference to the admitted source and recipient: %s', async binding => {
    const { controller, worker, source } = fixture();
    const service = { executionRevision: 'fixture-image-v1', provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10 };
    const recipientDigest = 'a'.repeat(64);
    const admission = { version: GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, sourceAssetId: source.id, sourceSha256: binding === 'source-mismatch' ? 'b'.repeat(64) : await digestGeneralImagePixels(source), width: source.width, height: source.height, imageService: service, recipientDigest };
    const originalReference = { version: GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, ready: true, executionRevision: service.executionRevision, recipientDigest: binding === 'recipient-mismatch' ? 'c'.repeat(64) : recipientDigest, ...GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS };
    let releaseStatus!: (status: Awaited<ReturnType<GeneralImageWorkerPort['status']>>) => void;
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: service, originalReference }).mockImplementationOnce(() => new Promise(resolve => { releaseStatus = resolve; }));
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
    const started = controller.start({ ...input(source), maxImageCostMicros: 100, originalReferenceSharing: admission });
    await vi.waitFor(() => expect(worker.status).toHaveBeenCalledTimes(1));
    expect(controller.steer('Keep the sky unchanged.')).toBe('queued');
    releaseStatus({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: service, originalReference });
    await started;
    expect(worker.propose).toHaveBeenCalledTimes(1);
    const request = vi.mocked(worker.propose).mock.calls[0]![0];
    expect(request.userDirections).toEqual(['Keep the sky unchanged.']);
    expect(request.originalReferenceAdmission).toBeUndefined();
    await controller.correct('Refine the result.');
    const next = vi.mocked(worker.propose).mock.calls[1]![0];
    if (binding === 'matched') expect(next.originalReferenceAdmission).toEqual(admission);
    else expect(next.originalReferenceAdmission).toBeUndefined();
    controller.dispose();
  });

  it.each(['stop', 'expiry', 'recipient-change', 'steer'] as const)('keeps original-reference initialization bounded after %s during digest', async change => {
    const { controller: unused, worker, canvas } = fixture();
    unused.dispose();
    // A source no earlier test digested, hashed without the shared digest cache, so the controller's digest is the one held.
    const sourceBytes = [61 + ['stop', 'expiry', 'recipient-change', 'steer'].indexOf(change), 7, 9, 255];
    const source = asset('source', 'source', sourceBytes);
    let clock = 100;
    const controller = createGeneralImageTaskController(worker, canvas, { now: () => clock, createTaskId: () => 'race-task' });
    const service = { executionRevision: 'fixture-image-v1', provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10 };
    const recipientDigest = 'a'.repeat(64);
    const admission = { version: GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, sourceAssetId: source.id, sourceSha256: await sha256Bytes(Uint8Array.from(sourceBytes)), width: source.width, height: source.height, imageService: service, recipientDigest };
    const originalReference = { version: GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, ready: true, executionRevision: service.executionRevision, recipientDigest, ...GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS };
    let releaseStatus!: (status: Awaited<ReturnType<GeneralImageWorkerPort['status']>>) => void;
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: service, originalReference }).mockImplementationOnce(() => new Promise(resolve => { releaseStatus = resolve; }));
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
    const started = controller.start({ ...input(source), maxImageCostMicros: 100, originalReferenceSharing: admission });
    await vi.waitFor(() => expect(worker.status).toHaveBeenCalledTimes(1));
    const subtle = crypto.subtle, originalDigest = subtle.digest.bind(subtle);
    let releaseDigest!: () => void;
    const gate = new Promise<void>(resolve => { releaseDigest = resolve; });
    const digest = vi.spyOn(subtle, 'digest').mockImplementation(async (...args) => { await gate; return originalDigest(...args); });
    try {
      releaseStatus({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: service, originalReference });
      await vi.waitFor(() => expect(digest).toHaveBeenCalled());
      if (change === 'stop') controller.stop();
      if (change === 'expiry') clock = Number.MAX_SAFE_INTEGER;
      if (change === 'recipient-change') originalReference.recipientDigest = 'c'.repeat(64);
      if (change === 'steer') { expect(controller.steer('First direction.')).toBe('queued'); expect(controller.steer('Keep the sky.')).toBe('replaced'); }
      releaseDigest();
      await started;
      if (change === 'recipient-change') {
        expect(worker.propose).toHaveBeenCalledTimes(1);
        expect(vi.mocked(worker.propose).mock.calls[0]![0].originalReferenceAdmission).toBeUndefined();
      } else if (change === 'steer') {
        expect(worker.propose).toHaveBeenCalledTimes(1);
        expect(vi.mocked(worker.propose).mock.calls[0]![0].userDirections).toEqual(['Keep the sky.']);
        await controller.correct('Refine the result.');
        expect(vi.mocked(worker.propose).mock.calls[1]![0].originalReferenceAdmission).toEqual(admission);
      } else expect(worker.propose).not.toHaveBeenCalled();
    } finally {
      releaseDigest(); digest.mockRestore(); controller.dispose();
    }
  });

  it('releases the whole-raster string memos when a task is stopped, fails or is disposed, and keeps them while a result is open', async () => {
    const memo = { width: 1, height: 1, rgbaBase64: 'AAAA/w==' };
    const { controller, worker, source } = fixture();
    let releasePropose!: () => void;
    vi.mocked(worker.propose).mockImplementationOnce(request => new Promise(resolve => {
      releasePropose = () => resolve(generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
    }));
    const running = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    seedGeneralImagePixelDigest(memo, 'd'.repeat(64));
    expect(generalImagePixelStringCacheBytes()).toBeGreaterThan(0);
    controller.stop();
    expect(controller.getSnapshot().phase).toBe('stopped');
    expect(generalImagePixelStringCacheBytes()).toBe(0);
    releasePropose(); await running;

    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
    await controller.start(input(source));
    expect(controller.getSnapshot().phase).toBe('partial');
    seedGeneralImagePixelDigest(memo, 'd'.repeat(64));
    expect(generalImagePixelStringCacheBytes()).toBeGreaterThan(0);
    controller.dispose();
    expect(generalImagePixelStringCacheBytes()).toBe(0);

    const failing = fixture();
    vi.mocked(failing.worker.propose).mockRejectedValueOnce(new Error('offline'));
    seedGeneralImagePixelDigest(memo, 'd'.repeat(64));
    await failing.controller.start(input(failing.source));
    expect(failing.controller.getSnapshot().phase).toBe('failed');
    expect(generalImagePixelStringCacheBytes()).toBe(0);
    failing.controller.dispose();
  });

  it('does not adopt original-reference initialization after Stop and a fresh Start', async () => {
    const { controller, worker } = fixture();
    const sourceBytes = [71, 7, 9, 255];
    const source = asset('source', 'source', sourceBytes);
    const service = { executionRevision: 'fixture-image-v1', provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10 };
    const recipientDigest = 'a'.repeat(64);
    const admission = { version: GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, sourceAssetId: source.id, sourceSha256: await sha256Bytes(Uint8Array.from(sourceBytes)), width: source.width, height: source.height, imageService: service, recipientDigest };
    const originalReference = { version: GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, ready: true, executionRevision: service.executionRevision, recipientDigest, ...GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS };
    let releaseStatus!: (status: Awaited<ReturnType<GeneralImageWorkerPort['status']>>) => void;
    vi.mocked(worker.status).mockImplementationOnce(() => new Promise(resolve => { releaseStatus = resolve; }));
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Fresh.', unmet: [] }));
    const old = controller.start({ ...input(source), maxImageCostMicros: 100, originalReferenceSharing: admission });
    await vi.waitFor(() => expect(worker.status).toHaveBeenCalledTimes(1));
    const subtle = crypto.subtle, originalDigest = subtle.digest.bind(subtle);
    let releaseDigest!: () => void;
    const gate = new Promise<void>(resolve => { releaseDigest = resolve; });
    const digest = vi.spyOn(subtle, 'digest').mockImplementation(async (...args) => { await gate; return originalDigest(...args); });
    try {
      releaseStatus({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: service, originalReference });
      await vi.waitFor(() => expect(digest).toHaveBeenCalled());
      controller.stop();
      digest.mockRestore();
      await controller.start(input(source));
      releaseDigest();
      await old;
      expect(worker.propose).toHaveBeenCalledTimes(1);
      expect(vi.mocked(worker.propose).mock.calls[0]![0].originalReferenceAdmission).toBeUndefined();
      expect(controller.getSnapshot()).toMatchObject({ taskId: 'task-3', phase: 'partial' });
    } finally {
      releaseDigest(); digest.mockRestore(); controller.dispose();
    }
  });

  it('retains an undeliverable queued direction when preview preparation fails before dispatch', async () => {
    const source = asset('source', 'source');
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
    };
    let releaseStatus!: (status: Awaited<ReturnType<GeneralImageWorkerPort['status']>>) => void;
    vi.mocked(worker.status).mockImplementation(() => new Promise(resolve => { releaseStatus = resolve; }));
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
      createTaskId: () => 'task-preview',
      createPreview: async () => { throw new Error('preview unavailable'); },
    });

    const started = controller.start({ ...input(source), sharePreviews: true });
    await vi.waitFor(() => expect(worker.status).toHaveBeenCalledTimes(1));
    expect(controller.steer('Keep the original sky.')).toBe('queued');
    releaseStatus({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null });
    await started;

    expect(worker.propose).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', pendingDirection: { text: 'Keep the original sky.' } });
    expect(controller.getSnapshot().journal.some(entry => entry.event === 'direction-delivered')).toBe(false);
  });

  it('records a late planner completion only on its stopped task summary', async () => {
    const { controller, worker, source } = fixture();
    let release!: (proposal: import('@/lib/automation/generalImage/types').GeneralImageProposal) => void;
    vi.mocked(worker.propose).mockImplementation(generalImageTestImplementation(() => new Promise(resolve => { release = resolve; })));
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    controller.stop();
    await Promise.resolve();
    const stopped = controller.getSnapshot();
    const before = stopped.tasks.find(task => task.taskId === 'task-1')!;
    const journal = stopped.journal;
    release({ kind: 'experiment', program: 'late', explanation: 'Late planner response.' });
    await started;
    const after = controller.getSnapshot();
    const summary = after.tasks.find(task => task.taskId === 'task-1')!;

    expect(summary.lateResultsIgnored).toBe(before.lateResultsIgnored + 1);
    expect(after).toMatchObject({ phase: 'stopped', activeRequest: null, candidates: [], modelCalls: stopped.modelCalls, experiments: stopped.experiments });
    expect(after.journal).toEqual(journal);
  });

  it('continues an all-requirements task from a strict-coverage incumbent without combining claims across candidates', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'plan', requirements: ['Warm the color.', 'Keep the background unchanged.'], summary: 'Two requirements.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'warm', explanation: 'Warm the colors.', requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Warmth is correct.', issues: [], metRequirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'preserve', explanation: 'Preserve the background.', requirementIds: ['req-1', 'req-2'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Both requirements are correct.', issues: [], metRequirementIds: ['req-1', 'req-2'] }));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([30, 20, 10, 255]), report: { summary: 'Warmer.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([40, 30, 20, 255]), report: { summary: 'Warm and preserved.', measurements: {} } });

    controller.setPace('until-complete');
    const started = controller.start({ ...input(source), sharePreviews: true });
    await started;

    const view = controller.getSnapshot();
    // keep the per-candidate attribution visible if this strict-superset gate regresses.
    expect(view.candidates.map(candidate => candidate.metRequirementIds)).toEqual([['req-1'], ['req-1', 'req-2']]);
    expect(view).toMatchObject({ phase: 'ready', incumbentCandidateId: 'candidate-2', selectedCandidateId: 'candidate-2' });
    expect(view.requirements.map(requirement => requirement.status)).toEqual(['met', 'met']);
    expect(view.candidates[0]?.metRequirementIds).toEqual(['req-1']);
    expect(view.candidates[1]?.metRequirementIds).toEqual(['req-1', 'req-2']);
    expect(vi.mocked(worker.experiment).mock.calls[1]![0].assets).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'previous-candidate' })]));
    controller.selectCandidate('candidate-1');
    expect(controller.getSnapshot().canProceed).toBe(false);
  });

  it('rejects a zero-change candidate locally without sending private evidence to a critic or planner', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'noop', explanation: 'Try an edit.' }));
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([10, 20, 30, 255]), report: { summary: 'No-op.', measurements: {} } });

    await controller.start(input(source));

    expect(worker.propose).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', candidates: [expect.objectContaining({ review: 'rejected' })] });
    expect(controller.getSnapshot().attempts).toEqual([expect.objectContaining({ outcome: 'no-change', changedPixels: 0 })]);
  });

  it('claims Proceed synchronously and keeps its original deadline and counters', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'plan', requirements: ['Warm the color.', 'Keep the background unchanged.'], summary: 'Two requirements.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'warm', explanation: 'Warm the colors.', requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Warmth is correct.', issues: [], metRequirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The remaining requirement needs another pass.', unmet: ['req-2'] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([30, 20, 10, 255]), report: { summary: 'Warmer.', measurements: {} } });

    await controller.start({ ...input(source), sharePreviews: true });
    const before = controller.getSnapshot();
    expect(before).toMatchObject({ phase: 'ready', incumbentCandidateId: 'candidate-1', requirements: [expect.objectContaining({ id: 'req-1', status: 'met' }), expect.objectContaining({ id: 'req-2', status: 'open' })] });
    expect(before.canProceed).toBe(true);
    await Promise.all([controller.proceed(), controller.proceed()]);

    const after = controller.getSnapshot();
    expect(worker.propose).toHaveBeenCalledTimes(4);
    expect(after).toMatchObject({ phase: 'partial', experiments: before.experiments, modelCalls: before.modelCalls + 1, taskId: before.taskId, deadlineAt: before.deadlineAt });
    expect(after.journal.filter(entry => entry.event === 'proceed')).toHaveLength(1);
  });

  it('uses the retained candidate rather than a selected alternate to decide and prepare Proceed', async () => {
    const { controller, worker, source } = fixture();
    let resolveSecondCritic!: (proposal: import('@/lib/automation/generalImage/types').GeneralImageProposal) => void;
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'plan', requirements: ['Warm the color.', 'Keep the background unchanged.'], summary: 'Two requirements.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'warm', explanation: 'Warm the color.', requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Warmth is correct.', issues: [], metRequirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'background', explanation: 'Keep the background.', requirementIds: ['req-2'] }))
      .mockImplementationOnce(generalImageTestImplementation(() => new Promise(resolve => { resolveSecondCritic = resolve; })))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Another pass is available.', unmet: ['req-2'] }));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([30, 20, 10, 255]), report: { summary: 'Warm.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([40, 30, 20, 255]), report: { summary: 'Background.', measurements: {} } });

    controller.setPace('until-complete');
    const started = controller.start({ ...input(source), sharePreviews: true });
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(5));
    controller.setPace('until-accepted');
    resolveSecondCritic({ kind: 'critique', verdict: 'accept', summary: 'Background is correct.', issues: [], metRequirementIds: ['req-2'] });
    await started;

    expect(controller.getSnapshot()).toMatchObject({ incumbentCandidateId: 'candidate-1', selectedCandidateId: 'candidate-1' });
    controller.selectCandidate('candidate-2');
    expect(controller.getSnapshot().requirements.map(requirement => requirement.status)).toEqual(['open', 'met']);
    expect(controller.getSnapshot().canProceed).toBe(true);
    await controller.proceed();

    const proceedRequest = vi.mocked(worker.propose).mock.calls[5]![0];
    expect(proceedRequest).toMatchObject({ role: 'planner', requirements: [expect.objectContaining({ id: 'req-1', status: 'met' }), expect.objectContaining({ id: 'req-2', status: 'open' })] });
    expect(proceedRequest.previews).toEqual(expect.arrayContaining([expect.objectContaining({ assetId: 'previous-candidate' })]));
    expect(controller.getSnapshot().selectedCandidateId).toBe('candidate-1');
  });

  it('restores the retained candidate after a Proceed critic transport failure', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'plan', requirements: ['Warm the color.', 'Keep the background unchanged.'], summary: 'Two requirements.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'warm', explanation: 'Warm the color.', requirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Warmth is correct.', issues: [], metRequirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'background', explanation: 'Keep the background.', requirementIds: ['req-2'] }))
      .mockRejectedValueOnce(new Error('critic unavailable'));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([30, 20, 10, 255]), report: { summary: 'Warm.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([40, 30, 20, 255]), report: { summary: 'Background.', measurements: {} } });

    await controller.start({ ...input(source), sharePreviews: true });
    expect(controller.getSnapshot().canProceed).toBe(true);
    await controller.proceed();

    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', selectedCandidateId: 'candidate-1', incumbentCandidateId: 'candidate-1', canProceed: true });
    expect(controller.getSnapshot().requirements.map(requirement => requirement.status)).toEqual(['met', 'open']);
    expect(controller.getSnapshot().candidates[1]).toMatchObject({ review: 'unreviewed', reviewSummary: 'The visual critic was unavailable.' });
  });

  it('batches up to four planner inspection views in one turn and retains all captured crops across subsequent turns', async () => {
    const { worker, canvas } = fixture();
    // Downscaled whole-image previews, as in production, so single-pixel crops add detail rather than repeating native coverage.
    const controller = createGeneralImageTaskController(worker, canvas, { createTaskId: () => 'task-batched', createPreview: async (image, assetId, role) => ({ assetId, role, width: Math.min(image.width, 512), height: image.height, dataUrl: 'data:image/png;base64,AA==' }) });
    const wideSource: GeneralImageAsset = {
      id: 'source',
      name: 'Wide',
      role: 'source',
      // Wider than the 512-pixel preview so single-pixel crops add native detail instead of being native-covered.
      ...encodeGeneralImagePixels(1024, 1, Uint8Array.from({ length: 4096 }, (_, index) => index % 4 === 3 ? 255 : index % 251))!,
    };
    const fourViews = [0, 256, 512, 768].map(x => ({ assetId: 'source', rect: { x, y: 0, width: 1, height: 1 } }));
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'inspect', views: fourViews }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit after batched inspection.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'revise', summary: 'Refine tone.', issues: ['Slightly cool.'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stopped after repair check.', unmet: ['req-1'] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce({
      kind: 'candidate',
      pixels: encodeGeneralImagePixels(1024, 1, Uint8Array.from({ length: 4096 }, (_, index) => index % 4 === 3 ? 255 : index === 0 ? 15 : index % 251))!,
      report: { summary: 'Adjusted.', measurements: {} },
    });

    await controller.start({ ...input(wideSource), sharePreviews: true });

    const calls = vi.mocked(worker.propose).mock.calls.map(([req]) => req);
    expect(calls[1]!.previews.filter(preview => preview.crop !== undefined)).toHaveLength(4);
    expect(calls[2]!.role).toBe('critic');
    expect(calls[2]!.verifiedFacts).toEqual({ dimensionsMatchSource: true, sourceWidth: 1024, sourceHeight: 1, candidateWidth: 1024, candidateHeight: 1, totalPixels: 1024, changedPixels: 1, sourceAlphaPreserved: true, alphaMismatchPixels: 0, maxAlphaDelta: 0, permissionMaskPresent: false, outsidePermissionPreserved: null, outsidePermissionMismatchPixels: null, maxOutsidePermissionDelta: null });
    expect(calls[3]!.verifiedFacts).toEqual(calls[2]!.verifiedFacts);
    expect(calls[3]!.feedback).toContain(`Verified harness facts: dimensionsMatchSource=true (${dimensionText(1024, 1, '')}); sourceAlphaPreserved=true (0/1024 mismatched, maxAlphaDelta=0)`);
    expect(calls[3]!.previews.filter(preview => preview.crop !== undefined)).toHaveLength(4);
    // Every request the controller emits stays admissible on the wire and keeps its facts.
    for (const call of calls) expect(parseGeneralImageModelRequest(call)).not.toBeNull();
    expect(parseGeneralImageModelRequest(calls[2]!)?.verifiedFacts).toEqual(calls[2]!.verifiedFacts);
  });

});

it('carries explicitly attached references into the next turn and experiment under the same sharing choices and limits', async () => {
  const { controller, worker, source } = fixture();
  const reference = asset('reference', 'reference');
  vi.mocked(worker.propose)
    .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'question', question: 'Please add a reference photo.', options: [] }))
    .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Use the reference.' }))
    .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Done.', issues: [] }));
  vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([30, 40, 50, 255]), report: { summary: 'Changed.', measurements: {} } });
  await controller.start({ ...input(source), sharePreviews: true });
  expect(controller.getSnapshot().phase).toBe('needs-input');
  await controller.answer('Use this reference.', [reference]);
  expect(vi.mocked(worker.propose).mock.calls[1]![0]).toMatchObject({ shareEvidence: true, assets: expect.arrayContaining([expect.objectContaining({ id: 'reference', role: 'reference' })]), previews: expect.arrayContaining([expect.objectContaining({ assetId: 'reference', role: 'reference' })]) });
  expect(vi.mocked(worker.experiment).mock.calls[0]![0].assets).toContainEqual(reference);
});

it('records the specific source-changed cause when publication refuses a stale capture', async () => {
  const { controller, worker, canvas, source } = fixture();
  vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Adjust.' }));
  vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([30, 40, 50, 255]), report: { summary: 'Changed.', measurements: {} } });
  vi.mocked(canvas.publish).mockResolvedValue({ status: 'stale' });
  await controller.start(input(source));
  await expect(controller.keep('human')).resolves.toEqual({ status: 'stale' });
  expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', terminalReason: 'source-changed' });
});

it('rejects invalid question attachments before advancing intent or buying another turn', async () => {
  const { controller, worker, source } = fixture();
  vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'question', question: 'Please add a reference.', options: [] }));
  await controller.start(input(source));
  const before = controller.getSnapshot();
  for (const references of [[source], [asset('source', 'reference')], [asset('bad', 'reference', [])], Array.from({ length: 8 }, (_, i) => asset(`ref-${i}`, 'reference'))]) {
    await controller.answer('Use these.', references);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'needs-input', intentRevision: before.intentRevision, modelCostMicros: before.modelCostMicros });
    expect(worker.propose).toHaveBeenCalledTimes(1);
  }
});

it('retains an actual over-cap receipt in the panel state and blocks further paid images', async () => {
 const {controller,worker,source}=fixture();
 const descriptor={provider:'image-test',model:'image-model',maxCostMicrosPerCall:10,executionRevision:'fixture-image-v1'};
 vi.mocked(worker.status).mockResolvedValue({version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'test-model',providerReady:true,modelRouting:GENERAL_IMAGE_TEST_POLICY,generativeReview:{version:'general-image-generative-review-v1',executionRevision:'direct-expert-generative-review-v1',ready:true},imageService:descriptor});
 vi.mocked(worker.propose).mockImplementationOnce(async request=>generalImageTestTurn(request,{kind:'image-edit',prompt:'Warm',sourceAssetId:'source',maskAssetId:null,explanation:'Warm'})).mockImplementationOnce(async request=>generalImageTestTurn(request,{kind:'image-edit',prompt:'Warm again',sourceAssetId:'source',maskAssetId:null,explanation:'Try another paid image'})).mockImplementation(async request=>generalImageTestTurn(request,{kind:'question',question:'Stop here?',options:[]}));
 vi.mocked(worker.imageEdit).mockResolvedValue({pixels:pixels([10,20,30,255]),summary:'Edited',measurements:{},reservedMicros:10,chargedMicros:12,costStatus:'actual',usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1}});
 await controller.start({...input(source),maxImageCostMicros:100,sharePreviews:true});
 expect(worker.imageEdit).toHaveBeenCalledOnce();
 expect(controller.getSnapshot()).toMatchObject({imageCostMicros:12,imageReceipts:[{chargedMicros:12,costStatus:'actual',reservedMicros:10}]});
 expect(controller.getSnapshot().journal.some(entry=>entry.summary.includes('more than your'))).toBe(true);
 expect(worker.imageEdit).toHaveBeenCalledOnce();
 expect(worker.propose).toHaveBeenCalledTimes(3);
 expect(worker.imageEdit).toHaveBeenCalledOnce();
 expect(vi.mocked(worker.propose).mock.calls[2]![0].feedback).toContain('image');
 controller.dispose();
});

it.each([8,12])('settles a failed image response to %i and refuses a second dispatch on overage even after an explicit correction',async chargedMicros=>{
 const {controller,worker,source}=fixture();
 const descriptor={provider:'image-test',model:'image-model',maxCostMicrosPerCall:10,executionRevision:'fixture-image-v1'};
 vi.mocked(worker.status).mockResolvedValue({version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'test-model',providerReady:true,modelRouting:GENERAL_IMAGE_TEST_POLICY,imageService:descriptor});
 const edit={kind:'image-edit' as const,prompt:'Warm',sourceAssetId:'source',maskAssetId:null,explanation:'Warm'};
 vi.mocked(worker.propose)
   .mockImplementationOnce(async request=>generalImageTestTurn(request,edit))
   .mockImplementationOnce(async request=>generalImageTestTurn(request,{kind:'finish',outcome:'partial',summary:'First failed.',unmet:[]}))
   .mockImplementationOnce(async request=>generalImageTestTurn(request,generalImageTestReconciliation(request)))
   .mockImplementationOnce(async request=>generalImageTestTurn(request,edit))
   .mockImplementation(async request=>generalImageTestTurn(request,{kind:'question',question:'Stop?',options:[]}));
 const receipt={chargedMicros,reservedMicros:10,costStatus:'actual' as const,usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1}};
 vi.mocked(worker.imageEdit).mockRejectedValue(new GeneralImageImageServiceError('invalid','sent',undefined,undefined,receipt));
 await controller.start({...input(source),maxImageCostMicros:100});
 expect(worker.imageEdit).toHaveBeenCalledTimes(1);
 await controller.correct('Try again');
 expect(worker.imageEdit).toHaveBeenCalledTimes(chargedMicros>10?1:2);
 expect(controller.getSnapshot()).toMatchObject({imageCostMicros:chargedMicros*(chargedMicros>10?1:2)});
 expect(controller.getSnapshot().imageReceipts).toContainEqual(receipt);
 controller.dispose();
});

it('records actual spend before rejecting an unexpected post-response method receipt',async()=>{
 const {controller,worker,source}=fixture();
 const imageService={provider:'image-test',model:'image-model',maxCostMicrosPerCall:10,executionRevision:'fixture-image-v1'};
 vi.mocked(worker.status).mockResolvedValue({version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'test-model',providerReady:true,modelRouting:GENERAL_IMAGE_TEST_POLICY,imageService});
 vi.mocked(worker.propose).mockImplementation(async request=>generalImageTestTurn(request,{kind:'image-edit',prompt:'Warm',sourceAssetId:'source',maskAssetId:null,explanation:'Warm'}));
 vi.mocked(worker.imageEdit).mockResolvedValue({pixels:pixels([40,50,60,255]),summary:'Edited',measurements:{},chargedMicros:12,reservedMicros:10,costStatus:'actual',usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1},method:{contentDigest:'a'.repeat(64),invocationDigest:'b'.repeat(64),serviceContextDigest:'c'.repeat(64)}});
 await controller.start({...input(source),maxImageCostMicros:100});
 expect(controller.getSnapshot()).toMatchObject({phase:'failed',imageCostMicros:12,imageReceipts:[{chargedMicros:12,reservedMicros:10,costStatus:'actual'}]});
 expect(worker.imageEdit).toHaveBeenCalledOnce();controller.dispose();
});

it('feeds a structured cross-attempt ledger in feedback and journal, tags observations with candidateId, and keeps candidate-1 program across gate-fail and compile:resource-limit refusal', async () => {
  const { worker, canvas, source } = fixture();
  const gate = vi.fn((candidate: { id: string }) =>
    candidate.id === 'candidate-1'
      ? { pass: true, failures: [], measured: ['person-identity'] }
      : { pass: false, failures: ['person-identity: p95 deltaE 14.2 > 6.0'], measured: ['person-identity'] },
  );
  const controller = createGeneralImageTaskController(worker, canvas, {
    deliveryPolicy: { gate, gateVetoesAccept: true },
  });
  const goodProgram = 'def edit(images, context):\n    return refine_overlay_residue(images["source"], images["source"][..., 3] > 0)';
  const badGateProgram = 'def edit(images, context):\n    return unmix_overlay_text(images["source"], images["source"][..., 3] > 0)';
  const oversizedProgram = 'def edit(images, context):\n    # huge\n    return images["source"]';

  let plannerTurn = 0;
  vi.mocked(worker.propose).mockImplementation(async request => {
    if (request.role === 'critic') {
      return generalImageTestTurn(request, {
        kind: 'critique',
        verdict: 'revise',
        summary: 'Residual edge remains.',
        issues: ['Faint edge at left side.'],
        metRequirementIds: [],
        unmetRequirementIds: [request.requirements[0]!.id],
      });
    }
    plannerTurn += 1;
    if (plannerTurn === 1) return generalImageTestTurn(request, { kind: 'experiment', program: goodProgram, explanation: 'First attempt with refine_overlay_residue.' });
    if (plannerTurn === 2) return generalImageTestTurn(request, { kind: 'experiment', program: badGateProgram, explanation: 'Second attempt that fails person-identity gate.' });
    if (plannerTurn === 3) return generalImageTestTurn(request, { kind: 'experiment', program: oversizedProgram, explanation: 'Third attempt hits compile resource limit.' });
    return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Deliver best candidate.', unmet: [] });
  });
  vi.mocked(worker.experiment)
    .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([40, 50, 60, 255]), report: { summary: 'Cleaned plate.', measurements: {} } })
    .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([90, 100, 110, 255]), report: { summary: 'Over-edited face.', measurements: {} } })
    .mockResolvedValueOnce({ kind: 'refused', diagnostic: { stage: 'compile', code: 'resource-limit', exceptionClass: null, programLine: null } });

  await controller.start({ ...input(source), sharePreviews: true });
  const plannerRequests = vi.mocked(worker.propose).mock.calls
    .map(([req]) => req)
    .filter(req => req.role === 'planner');
  expect(plannerRequests).toHaveLength(4);
  const turn4 = plannerRequests[3]!;
  expect(turn4.previousProgram).toBe(goodProgram);
  expect(turn4.feedback).toContain('candidate-1 [BEST #1]');
  expect(turn4.feedback).toContain('gate=PASS');
  expect(turn4.feedback).toContain('candidate-2 [GATE-FAIL]');
  expect(turn4.feedback).toContain('gate=FAIL(person-identity)');
  expect(turn4.feedback).toContain('helpers=refine_overlay_residue');
  expect(turn4.feedback).toContain('reason=compile:resource-limit');
  expect(turn4.journal.length).toBeGreaterThanOrEqual(3);
  expect(turn4.journal.some(entry => entry.candidateId === 'candidate-1' && entry.summary.includes('candidate-1 [BEST #1]'))).toBe(true);
  expect(turn4.journal.some(entry => entry.candidateId === 'candidate-2' && entry.summary.includes('gate=FAIL(person-identity)'))).toBe(true);
  expect(turn4.journal.some(entry => entry.stage === 'failure' && entry.summary.includes('compile:resource-limit'))).toBe(true);
  expect(turn4.observations.some(obs => 'report' in obs && obs.candidateId === 'candidate-1')).toBe(true);
  expect(turn4.observations.some(obs => 'report' in obs && obs.candidateId === 'candidate-2')).toBe(true);
  // Critic turns always keep journal and previousProgram empty.
  const criticRequests = vi.mocked(worker.propose).mock.calls
    .map(([req]) => req)
    .filter(req => req.role === 'critic');
  for (const criticReq of criticRequests) {
    expect(criticReq.journal).toEqual([]);
    expect(criticReq.previousProgram).toBeNull();
  }
  controller.dispose();
});
