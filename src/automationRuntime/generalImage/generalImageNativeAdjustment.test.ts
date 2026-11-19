import { GENERAL_IMAGE_TEST_POLICY, generalImageTestImplementation } from '@/test/generalImageModelFixture';
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { createGeneralImageTaskController } from './generalImageTaskController';

const pixel = (value: number) => ({ width: 2, height: 1, rgbaBase64: btoa(String.fromCharCode(value, 20, 30, 255, 10, 20, 30, 255)) });
const source: GeneralImageAsset = { id: 'source', name: 'source', role: 'source', ...pixel(10) };
const region = { id: 'region-1', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: 'd1802f7855373b702f3d9553ff46dc49294bbde4094b43070591132c9ac7a57c', maskSha256: 'ea5dbf9596d187e9500f23e9a680109475341cf4e81f7e043f7d97152c10772f', width: 2, height: 1, provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5, score: 0.9, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(255, 0)) };
const segment: GeneralImageProposal = { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } }, explanation: 'Find subject.' };
const input = { goal: 'Light the subject.', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'key', sharePreviews: true, maxImageCostMicros: 0 , maxModelCostMicros: 5_000_000};
function fixture(now?: () => number, rejectCandidatePreview = false) {
  const worker: GeneralImageWorkerPort = { status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, nativeAdjustmentStep: { version: 'general-image-native-adjustment-step-v1', executionRevision: 'native-adjustment-continuation-v1', ready: true }, regionCapabilities: [{ modelId: region.modelId, checkpointSha256: region.checkpointSha256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] }), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), region: vi.fn().mockResolvedValue({ regions: [region], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } }), cancel: vi.fn().mockResolvedValue(undefined) };
  let index = 0;
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn(), stageNativeAdjustmentStep: vi.fn(async ({ step }) => ({ stagedId: `native-${++index}`, pixels: pixel(10 + index * 10), step })), stageComposition: vi.fn(async ({ plan }) => ({ stagedId: `stage-${++index}`, pixels: pixel(10 + index * 10), plan })), publishComposition: vi.fn(), releaseComposition: vi.fn(async () => {}) };
  const controller = createGeneralImageTaskController(worker, canvas, { createTaskId: () => 'task-1', createPreview: async (image, assetId, role) => { if (rejectCandidatePreview && role === 'candidate') throw new Error('preview failed'); return { assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }; }, ...(now ? { now } : {}) });
  return { controller, worker, canvas };
}

const step: GeneralImageProposal = { kind: 'native-adjustment-step', base: 'ORIGINAL', operations: [0.1, 0.2].map(brightness => ({ kind: 'masked-adjustment', regionId: region.id, adjustment: 'brightness-contrast', values: { brightness, contrast: 0 }, name: 'Light' })), explanation: 'Ordered local adjustments' };
const turns = (items: GeneralImageProposal[]) => generalImageTestImplementation(async () => items.shift() ?? finish);
const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: 'Partial', unmet: ['Light'] };
describe('finite native adjustment controller admission', () => {
  it('debits each operation but reviews one actual editable candidate without image-service readiness', async () => {
    const { controller, worker, canvas } = fixture();
    vi.mocked(worker.propose).mockImplementation(turns([segment, step, { kind: 'critique', verdict: 'accept', summary: 'Accepted', issues: [] }]));
    await controller.start(input);
    expect(canvas.stageNativeAdjustmentStep).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().experiments).toBe(3);
    const critics = vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'critic');
    expect(critics).toHaveLength(1);
    expect(critics[0]![0].browserCompositionEvidence?.kind).toBe('native-adjustment-step');
    expect(controller.getSnapshot().candidates[0]?.nativeAdjustmentStep?.operations).toHaveLength(2);
    expect(worker.imageEdit).not.toHaveBeenCalled();
  });
  it('releases a no-op final stage without spending a critic call', async () => {
    const { controller, worker, canvas } = fixture();
    vi.mocked(canvas.stageNativeAdjustmentStep!).mockImplementation(async ({ step }) => ({ stagedId: 'no-op', pixels: source, step }));
    vi.mocked(worker.propose).mockImplementation(turns([segment, step, finish]));
    await controller.start(input);
    expect(canvas.releaseComposition).toHaveBeenCalledWith('no-op');
    expect(vi.mocked(worker.propose).mock.calls.some(([request]) => request.role === 'critic')).toBe(false);
    expect(controller.getSnapshot().candidates[0]?.measurement.changedPixels).toBe(0);
  });
  it('refuses changed original transparency before candidate admission and review', async () => {
    const { controller, worker, canvas } = fixture();
    vi.mocked(canvas.stageNativeAdjustmentStep!).mockImplementation(async ({ step }) => ({ stagedId: 'alpha', pixels: { ...pixel(20), rgbaBase64: btoa(String.fromCharCode(20, 20, 30, 0, 10, 20, 30, 255)) }, step }));
    vi.mocked(worker.propose).mockImplementation(turns([segment, step, finish]));
    await controller.start(input);
    expect(canvas.releaseComposition).toHaveBeenCalledWith('alpha');
    expect(controller.getSnapshot().candidates).toHaveLength(0);
    expect(vi.mocked(worker.propose).mock.calls.some(([request]) => request.role === 'critic')).toBe(false);
  });
  it('retains a staged native result after Stop until Keep or disposal', async () => {
    const { controller, worker, canvas } = fixture();
    vi.mocked(worker.propose).mockImplementation(turns([segment, step, { kind: 'critique', verdict: 'accept', summary: 'Ready.', issues: [] }]));
    vi.mocked(canvas.publishComposition!).mockResolvedValue({ status: 'published', historyEntryId: 'history', layerId: 'layer', form: 'overlay', binding: input.binding, sourceKey: 'kept' });
    await controller.start(input);
    controller.stop();
    expect(controller.getSnapshot().candidates[0]?.stagedCompositionId).toBe('native-1');
    expect(canvas.releaseComposition).not.toHaveBeenCalledWith('native-1');
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
    expect(canvas.publishComposition).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ stagedId: 'native-1' }));
    controller.dispose();
  });
  it('releases a stage returned after Stop and does not request review', async () => {
    const { controller, worker, canvas } = fixture();
    vi.mocked(worker.propose).mockImplementation(turns([segment, step, finish]));
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    vi.mocked(canvas.stageNativeAdjustmentStep!).mockImplementation(async ({ step }) => { await gate; return { stagedId: 'late', pixels: pixel(20), step }; });
    const running = controller.start(input);
    await vi.waitFor(() => expect(canvas.stageNativeAdjustmentStep).toHaveBeenCalledTimes(1));
    const stopped = controller.stop(); release(); await Promise.all([running, stopped]);
    expect(canvas.releaseComposition).toHaveBeenCalledWith('late');
    expect(vi.mocked(worker.propose).mock.calls.some(([request]) => request.role === 'critic')).toBe(false);
  });
  it('rejects unavailable CURRENT metadata before native allocation or ordinary image dispatch', async () => {
    const { controller, worker, canvas } = fixture();
    vi.mocked(worker.propose).mockImplementation(turns([{ kind: 'native-adjustment-step', base: 'CURRENT', operations: [{ adjustment: 'brightness-contrast', values: { brightness: 0.1, contrast: 0 }, name: 'Light' }], explanation: 'Continue' }, finish]));
    await controller.start(input);
    expect(canvas.stageNativeAdjustmentStep).not.toHaveBeenCalled(); expect(worker.imageEdit).not.toHaveBeenCalled();
  });
  it('offers the native step to the planner only when previews are shared', async () => {
    for (const sharePreviews of [false, true]) {
      const { controller, worker } = fixture();
      vi.mocked(worker.propose).mockImplementation(turns([finish]));
      await controller.start({ ...input, sharePreviews });
      const planner = vi.mocked(worker.propose).mock.calls.find(([request]) => request.role === 'planner')![0];
      expect(parseGeneralImageModelRequest(planner)).not.toBeNull();
      expect(planner.nativeAdjustmentStep !== undefined).toBe(sharePreviews);
    }
  });
  it('refuses a native step the planner proposes while previews are private', async () => {
    const { controller, worker, canvas } = fixture();
    vi.mocked(worker.propose).mockImplementation(turns([segment, step, finish]));
    await controller.start({ ...input, sharePreviews: false });
    expect(canvas.stageNativeAdjustmentStep).not.toHaveBeenCalled();
  });
});

it('retains an editable stage when the review raises a concern so human Keep remains available', async () => {
  const { controller, worker, canvas } = fixture();
  vi.mocked(worker.propose).mockImplementation(turns([segment, step, { kind: 'critique', verdict: 'reject', summary: 'The edge looks rough.', issues: [] }, finish]));
  vi.mocked(canvas.publishComposition!).mockResolvedValue({ status: 'published', historyEntryId: 'history', layerId: 'layer', form: 'overlay', binding: input.binding, sourceKey: 'kept' });
  await controller.start(input);
  expect(canvas.releaseComposition).not.toHaveBeenCalledWith('native-1');
  await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
  expect(canvas.publishComposition).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ stagedId: 'native-1' }));
  expect(canvas.publish).not.toHaveBeenCalled();
  controller.dispose();
});

it('keeps the shown editable draft while a replacement is still being prepared', async () => {
  const { controller, worker, canvas } = fixture();
  let release!: (value: Awaited<ReturnType<NonNullable<GeneralImageCanvasPort['stageNativeAdjustmentStep']>>>) => void;
  const nextStage = new Promise<Awaited<ReturnType<NonNullable<GeneralImageCanvasPort['stageNativeAdjustmentStep']>>>>(resolve => { release = resolve; });
  vi.mocked(canvas.stageNativeAdjustmentStep!).mockImplementationOnce(async ({ step }) => ({ stagedId: 'shown', pixels: pixel(20), step })).mockImplementationOnce(() => nextStage);
  vi.mocked(worker.propose).mockImplementation(turns([segment, step, { kind: 'critique', verdict: 'reject', summary: 'The edge looks rough.', issues: [] }, step, finish]));
  vi.mocked(canvas.publishComposition!).mockResolvedValue({ status: 'published', historyEntryId: 'history', layerId: 'layer', form: 'overlay', binding: input.binding, sourceKey: 'kept' });
  const started = controller.start(input);
  await vi.waitFor(() => expect(canvas.stageNativeAdjustmentStep).toHaveBeenCalledTimes(2));
  expect(controller.getSnapshot().candidates[0]?.stagedCompositionId).toBe('shown');
  expect(canvas.releaseComposition).not.toHaveBeenCalledWith('shown');
  await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
  expect(canvas.publishComposition).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ stagedId: 'shown' }));
  if (step.kind !== 'native-adjustment-step') throw new Error('Expected native step.');
  release({ stagedId: 'late', pixels: pixel(30), step: { base: 'ORIGINAL', operations: step.operations } });
  await started;
  expect(controller.getSnapshot().phase).toBe('published');
  expect(canvas.releaseComposition).toHaveBeenCalledWith('late');
  controller.dispose();
});

it('retains an earlier native step beyond its task deadline for one chain Keep', async () => {
  const { worker, canvas } = fixture();
  const { createGeneralImageFollowupController, generalImageFollowups } = await import('./generalImageFollowupController');
  let clock = 1;
  let sequence = 0;
  const controller = createGeneralImageFollowupController(() => createGeneralImageTaskController(worker, canvas, {
    now: () => clock, createTaskId: () => `task-${++sequence}`,
    createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }),
  }), canvas);
  vi.mocked(worker.propose).mockImplementation(turns([segment, step, { kind: 'critique', verdict: 'accept', summary: 'Ready.', issues: [] },
    { kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Refine.' }, { kind: 'critique', verdict: 'accept', summary: 'Ready.', issues: [] }]));
  vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixel(50), report: { summary: 'Refined.', measurements: {} } });
  const live = new Set<string>();
  vi.mocked(canvas.stageNativeAdjustmentStep!).mockImplementation(async ({ step }) => { live.add('retained'); return { stagedId: 'retained', pixels: pixel(20), step }; });
  vi.mocked(canvas.releaseComposition!).mockImplementation(async id => { live.delete(id); });
  vi.mocked(canvas.publishComposition!).mockImplementation(async () => live.has('retained') ? { status: 'published', historyEntryId: 'history', layerId: 'layer', form: 'overlay', binding: input.binding, sourceKey: 'kept' } : { status: 'stale' });
  await controller.start(input);
  const session = generalImageFollowups(controller)!;
  await session.send('more red');
  expect(vi.mocked(worker.experiment).mock.calls[0]![0].assets.some(asset => asset.role === 'mask')).toBe(true);
  clock += 1_300_000;
  session.select(1); await Promise.resolve();
  expect(live.has('retained')).toBe(true);
  await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
  expect(canvas.publishComposition).toHaveBeenCalledOnce();
  expect(canvas.publish).not.toHaveBeenCalled();
  controller.dispose();
});

it('binds the narrow follow-up permission before first announcing a keepable native candidate', async () => {
  const { controller, worker } = fixture();
  vi.mocked(worker.propose).mockImplementation(turns([segment, step, { kind: 'critique', verdict: 'accept', summary: 'Ready.', issues: [] }]));
  let firstMask: GeneralImageAsset | null | undefined;
  const unsubscribe = controller.subscribe(() => {
    if (firstMask === undefined && controller.getSnapshot().selectedCandidateId) firstMask = controller.followupMask?.() ?? null;
  });
  await controller.start(input);
  expect(firstMask?.role).toBe('mask');
  expect(firstMask?.rgbaBase64).toBe(btoa(String.fromCharCode(0, 0, 0, 255, 0, 0, 0, 0)));
  unsubscribe(); controller.dispose();
});

it('continues a full-width native result after Keep without treating its preview as the source', async () => {
  const { worker, canvas } = fixture();
  const { createGeneralImageFollowupController, generalImageFollowups } = await import('./generalImageFollowupController');
  const { encodeGeneralImagePixels, bytesToBase64 } = await import('@/lib/automation/generalImage/pixels');
  const { sha256Bytes } = await import('@/lib/automation/core/digest');
  const pixels = (red: number) => {
    const bytes = new Uint8Array(2048 * 4);
    for (let offset = 0; offset < bytes.length; offset += 4) bytes.set([offset < 1024 * 4 ? red : 10, 20, 30, 255], offset);
    return { bytes, pixels: encodeGeneralImagePixels(2048, 1, bytes)! };
  };
  const original = pixels(10), result = pixels(20);
  const wideSource = { ...source, ...original.pixels };
  const wideResult = { ...source, ...result.pixels };
  const alpha = new Uint8Array(2048).fill(255, 0, 1024);
  vi.mocked(worker.region!).mockResolvedValue({ regions: [{ ...region, width: 2048, bounds: { x: 0, y: 0, width: 1024, height: 1 }, coverage: 0.5, sourceSha256: await sha256Bytes(original.bytes), maskSha256: await sha256Bytes(alpha), alpha8Base64: bytesToBase64(alpha) }], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } });
  vi.mocked(worker.propose).mockImplementation(turns([segment, step, { kind: 'critique', verdict: 'accept', summary: 'Ready.', issues: [] }, { kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Refine.' }, { kind: 'critique', verdict: 'accept', summary: 'Ready.', issues: [] }]));
  vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels(30).pixels, report: { summary: 'Refined.', measurements: {} } });
  vi.mocked(canvas.stageNativeAdjustmentStep!).mockImplementation(async ({ step }) => ({ stagedId: 'wide-native', pixels: result.pixels, step }));
  vi.mocked(canvas.publishComposition!).mockResolvedValue({ status: 'published', historyEntryId: 'history', layerId: 'layer', form: 'overlay', binding: input.binding, sourceKey: 'kept' });
  vi.mocked(canvas.capture).mockResolvedValue({ asset: wideResult, binding: { ...input.binding, revision: 2 }, sourceKey: 'kept' });
  let sequence = 0;
  const controller = createGeneralImageFollowupController(() => createGeneralImageTaskController(worker, canvas, { createTaskId: () => `task-${++sequence}`, createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }) }), canvas);
  await controller.start({ ...input, assets: [wideSource] });
  const session = generalImageFollowups(controller)!;
  expect(session.preview()!.width).toBe(1024);
  await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
  await session.send('more red');
  expect(worker.experiment).toHaveBeenCalledOnce();
  expect(vi.mocked(worker.experiment).mock.calls[0]![0].assets.find(asset => asset.role === 'source')!.width).toBe(2048);
  expect(session.snapshot().notice).toBeNull();
  controller.dispose();
});
