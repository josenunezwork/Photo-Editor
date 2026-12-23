/**
 * A yes to sending the whole photo is about one run, one known photo, one mark and one service. It is never assumed:
 * whatever the person starts next, a photo changed from outside, another mark or another service makes the engine ask again.
 */
import { describe, expect, it, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageCapture, type GeneralImageModelRequest,
  type GeneralImageServiceRequest, type GeneralImageTaskInput, type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { createWholePhotoConsent } from './wholePhotoStop';

const W = 32, H = 32;
const flat = (...colour: number[]) => encodeGeneralImagePixels(W, H, Uint8Array.from({ length: W * H * 4 }, (_, at) => colour[at % 4]!))!;
const photoOf = (shade: number): GeneralImageAsset => ({ id: 'source', name: 'photo.webp', role: 'source', ...flat(shade, 120, 120, 255) });
const maskOf = (columns: number): GeneralImageAsset => ({
  id: 'mask', name: 'Marked area', role: 'mask',
  ...encodeGeneralImagePixels(W, H, Uint8Array.from({ length: W * H * 4 }, (_, at) => Math.floor(at / 4) % W < columns ? 255 : 0))!,
});
const SERVICE = { provider: 'openai', model: 'image', maxCostMicrosPerCall: 150_000, executionRevision: 'openai-image-reference-png-v5' } as const;
const binding = (revision: number) => ({ documentId: 'doc-1', revision, generation: 1 });

describe('the yes', () => {
  const PHOTO = photoOf(120), MARK = maskOf(16);
  const INPUT = { assets: [PHOTO, MARK], areaEdit: true, areaOrigin: 'person', binding: binding(1), sourceKey: 'src-1' } as const satisfies Partial<GeneralImageTaskInput>;
  type Input = Parameters<typeof createWholePhotoConsent>[0]['input'] extends () => infer T ? NonNullable<T> : never;
  const whole = (service?: GeneralImageServiceRequest['imageService']): GeneralImageServiceRequest => ({
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Change it', source: PHOTO, mask: null, maxCostMicros: 150_000, ...(service ? { imageService: service } : {}),
  });
  /** Agree in one state, then ask about the same call in another. */
  function asksAfterYes(before: Input, now: Input, options: { service?: GeneralImageServiceRequest['imageService']; turn?: string | null } = {}) {
    let input = before, turn: string | null = 'task-1:0';
    const consent = createWholePhotoConsent({ input: () => input, service: () => SERVICE, turn: () => turn });
    expect(consent.needsClick(whole(SERVICE))).toBe(true);
    consent.agree();
    input = now; if (options.turn !== undefined) turn = options.turn;
    return consent.needsClick(whole('service' in options ? options.service : SERVICE));
  }
  it('counts again for the same photo, mark and service', () => {
    expect(asksAfterYes(INPUT, INPUT)).toBe(false);
    // A fresh capture of the unchanged document is the same photo.
    expect(asksAfterYes(INPUT, { ...INPUT, assets: [{ ...PHOTO }, { ...MARK }] })).toBe(false);
    // With nothing to name the document by, the very picture the turn holds is the proof.
    expect(asksAfterYes({ ...INPUT, sourceKey: null }, { ...INPUT, sourceKey: null })).toBe(false);
  });
  it.each<[string, Input, { service?: GeneralImageServiceRequest['imageService']; turn?: string | null }]>([
    ['a photo that is not known, unlike the first time', { ...INPUT, assets: [{ ...PHOTO }, MARK], sourceKey: null }, {}],
    ['the photo changed from outside', { ...INPUT, assets: [photoOf(200), MARK], binding: binding(2) }, {}],
    ['the same picture in a document that changed', { ...INPUT, binding: binding(2) }, {}],
    ['another document', { ...INPUT, binding: { ...INPUT.binding, documentId: 'doc-2' } }, {}],
    ['another photo key', { ...INPUT, assets: [photoOf(200), MARK], sourceKey: 'src-2' }, {}],
    ['another mark', { ...INPUT, assets: [PHOTO, maskOf(17)] }, {}],
    ['another region behind the same mark', { ...INPUT, canonicalRegionKey: 'region-2' }, {}],
    ['a mark that was dropped', { ...INPUT, assets: [PHOTO], startedFromMarkedArea: true }, {}],
    ['another provider', INPUT, { service: { ...SERVICE, provider: 'gemini' } }],
    ['another per-image limit', INPUT, { service: { ...SERVICE, maxCostMicrosPerCall: 500_000 } }],
    ['no named service', INPUT, { service: undefined }],
    ['another turn', INPUT, { turn: 'task-1:1' }],
    ['a turn that is not known', INPUT, { turn: null }],
  ])('does not count for %s', (_name, now, options) => {
    expect(asksAfterYes(INPUT, now, options)).toBe(true);
  });
  it('does not match an unknown photo with an unknown photo', () => {
    const unknown = (): Input => ({ ...INPUT, assets: [{ ...PHOTO }, MARK], binding: null, sourceKey: null });
    expect(asksAfterYes(unknown(), unknown())).toBe(true);
  });
  it('does not outlive the controller it was given to', () => {
    const consent = createWholePhotoConsent({ input: () => INPUT, service: () => SERVICE, turn: () => 'task-1:0' });
    consent.agree();
    expect(consent.needsClick(whole(SERVICE))).toBe(false);
    consent.reset();
    expect(consent.needsClick(whole(SERVICE))).toBe(true);
    expect(createWholePhotoConsent({ input: () => INPUT, service: () => SERVICE, turn: () => 'task-1:0' }).needsClick(whole(SERVICE))).toBe(true);
  });
});

/** One reliable part, the left half of the photo, that the planner edits with the whole photo sent. */
function halfScene() {
  const size = { width: W, height: H }, region = Uint8Array.from({ length: W * H }, (_, at) => at % W < W / 2 ? 255 : 0);
  const atlas: PartAtlas = { workingSize: size, nativeSize: size, getMask: () => region, isReliable: () => true, listPicks: () => [1], listParts: () => ['half'] };
  const scene: LayerProgramWireScene = {
    native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false, generativeEditAvailable: true,
    parts: [{ id: 'half', pick: 1, label: 'Half', kind: 'product', reliable: true, box: { left: 0, top: 0, right: 5000, bottom: 10000 } }],
  };
  return { scene, atlas };
}
function turn(first: { sourceKey: string | null }, later: { asset: GeneralImageAsset; revision: number; sourceKey: string | null }, extra: Partial<GeneralImageTaskInput> = {}) {
  let edits = 0, seq = 0;
  const imageEdit = vi.fn(async (request: GeneralImageServiceRequest) => ({
    pixels: flat(140 + 20 * (++edits), 120, 120, 255), summary: 'Draft', measurements: {}, chargedMicros: 47_000, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros,
  }));
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: SERVICE,
      generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    })),
    propose: vi.fn(async (request: GeneralImageModelRequest) => generalImageTestTurn(request, request.layerProgram?.mode === 'review' ? { kind: 'layer-program-review', findings: [], summary: 'Looks good.' } : {
      kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: 'Paid edit', intent: [{ id: 'int-1', say: 'Edit left half', layerId: 'l-1' }],
      pre: [{ id: 'l-1', kind: 'patch', where: { part: 'half' }, detail: 'none', source: { generative: { prompt: 'Generate realistic glass', refs: [] } } }],
    })),
    experiment: vi.fn(), imageEdit, cancel: vi.fn(async () => undefined),
  };
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(async (): Promise<GeneralImageCapture> => ({ binding: binding(later.revision), asset: later.asset, sourceKey: later.sourceKey })),
    publish: vi.fn(async () => ({ status: 'published' as const, historyEntryId: 'h-1', layerId: 'layer-1', binding: binding(2), sourceKey: first.sourceKey && 'src-2', form: 'replacement' as const })),
  };
  const controller = createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${String(++seq)}`,
    createPreview: async (preview, assetId, role) => ({ assetId, role, width: preview.width, height: preview.height, dataUrl: 'data:image/png;base64,AA==' }),
    layerProgramHooks: { buildSceneAndAtlas: halfScene, resolveMatte: (where, program, atlas, graph, context) => resolveMatte(where, program, atlas, graph, { ...context, confirmedQuery: true }) },
  });
  const input: GeneralImageTaskInput = {
    candidateCount: 1, goal: 'Generate realistic glass', assets: [photoOf(120)], startedFromMarkedArea: true, binding: binding(1), sourceKey: first.sourceKey,
    sharePreviews: true, maxImageCostMicros: 5_000_000, maxModelCostMicros: 5_000_000, ...extra,
  };
  return { controller, input, imageEdit };
}
describe('Continue after a yes asks again before the photo leaves', () => {
  it.each([
    ['Keep, with no key for the photo', { keep: true, first: { sourceKey: null }, later: { asset: photoOf(160), revision: 2, sourceKey: null } }],
    ['Keep, then Undo back to the same photo', { keep: true, first: { sourceKey: 'src-1' }, later: { asset: photoOf(120), revision: 3, sourceKey: 'src-1' } }],
    ['Stop, then a change to the photo from outside', { keep: false, first: { sourceKey: null }, later: { asset: photoOf(10), revision: 2, sourceKey: null } }],
  ])('after %s', async (_name, { keep, first, later }) => {
    const { controller, input, imageEdit } = turn(first, later);
    try {
      await controller.start(input);
      expect(imageEdit).not.toHaveBeenCalled();
      await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      expect(imageEdit).toHaveBeenCalledTimes(1);
      if (keep) expect((await controller.keep()).status).toBe('published');
      else controller.stop();
      await controller.continueAssignment!('Make it warmer');
      expect(imageEdit).toHaveBeenCalledTimes(1);
      expect(controller.getSnapshot().question?.text).toBe(PIXEL_LOCK_COPY.wholePhotoHoldHeadline);
      await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      expect(imageEdit).toHaveBeenCalledTimes(2);
    } finally { controller.dispose(); }
  });
});

describe.each<[string, Partial<GeneralImageTaskInput>]>([
  ['an area that is still marked', { assets: [photoOf(120), maskOf(16)], areaEdit: true, areaOrigin: 'person', startedFromMarkedArea: undefined }],
  ['an area an earlier turn dropped', {}],
])('a yes ends with its run: %s', (_name, extra) => {
  const same = { asset: photoOf(120), revision: 1, sourceKey: 'src-1' };
  const asks = (controller: ReturnType<typeof turn>['controller']) => controller.getSnapshot().question?.text === PIXEL_LOCK_COPY.wholePhotoHoldHeadline;
  it.each<[string, (controller: ReturnType<typeof turn>['controller']) => Promise<void>]>([
    ['Stop, then Continue', async controller => { controller.stop(); await controller.continueAssignment!(null); }],
    ['Stop, then Continue with new words', async controller => { controller.stop(); await controller.continueAssignment!('Make it warmer'); }],
  ])('%s asks again, though nothing changed', async (_way, next) => {
    const { controller, input, imageEdit } = turn({ sourceKey: 'src-1' }, same, extra);
    try {
      await controller.start(input);
      await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      expect(imageEdit).toHaveBeenCalledTimes(1);
      await next(controller);
      expect(asks(controller)).toBe(true);
      expect(imageEdit).toHaveBeenCalledTimes(1);
      await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      expect(imageEdit).toHaveBeenCalledTimes(2);
    } finally { controller.dispose(); }
  });
  it('Stop while the agreed call is out, then Continue, asks again', async () => {
    const { controller, input, imageEdit } = turn({ sourceKey: 'src-1' }, same, extra);
    let release!: () => void;
    const out = new Promise<void>(resolve => { release = resolve; });
    imageEdit.mockImplementationOnce(async request => { await out; return { pixels: flat(140, 120, 120, 255), summary: 'Draft', measurements: {}, chargedMicros: 47_000, costStatus: 'actual', reservedMicros: request.maxCostMicros }; });
    try {
      await controller.start(input);
      const answered = controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      await vi.waitFor(() => expect(imageEdit).toHaveBeenCalledTimes(1));
      controller.stop();
      release();
      await answered;
      await vi.waitFor(async () => { await controller.continueAssignment!(null); expect(asks(controller)).toBe(true); });
      expect(imageEdit).toHaveBeenCalledTimes(1);
    } finally { controller.dispose(); }
  });
});
