/**
 * Consent: a turn the person started for a marked area sends the image service nothing but crops of that area until
 * they press the whole-photo choice, whatever the per-image cap, the service, the kind of call or the way the turn went
 * on. The real controller runs; the worker is a stand-in that records what would leave. No provider is reached.
 */
import { rememberPhotoShare } from '@/lib/automation/generalImage/capturedPhotoShare';
import { describe, expect, it, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE } from '@/lib/automation/generalImage/approvedReferences';
import { GENERAL_IMAGE_SERVICE_FAILURE_COPY, GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageCapture, type GeneralImageModelRequest,
  type GeneralImageTaskInput, type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import { createGeneralImageSpendLedger } from './generalImageSpendLedger';
import { usePictureRest } from '@/lib/shell/pictureRest';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { wholePhotoRoute } from './imageRouteAvailability';
import { createWholePhotoConsent, WholePhotoConsentRequiredError } from './wholePhotoStop';

const W = 4, H = 2;
const PROMPT = 'Make locker glass contents realistic';
const pixels = (fill: (at: number) => readonly number[]) => {
  const data = new Uint8Array(W * H * 4);
  for (let at = 0; at < W * H; at += 1) data.set(fill(at), at * 4);
  return encodeGeneralImagePixels(W, H, data)!;
};
const source: GeneralImageAsset = { id: 'source', name: 'photo.webp', role: 'source', ...pixels(() => [120, 120, 120, 120]) };
const maskOf = (count: number): GeneralImageAsset => ({ id: 'mask', name: 'Marked area', role: 'mask', ...pixels(at => at < count ? [255, 255, 255, 255] : [0, 0, 0, 0]) });
const graphic: GeneralImageAsset = { id: 'graphic-1', name: 'logo.png', role: 'reference', ...pixels(() => [200, 200, 200, 200]) };

type Provider = 'openai' | 'gemini' | 'agy';
/** A Gemini service whose whole-photo minimum the browser does not know (lite-first), so a low cap still plans one. */
const REVISION = { openai: 'openai-image-reference-png-v5', gemini: 'gemini-image-jpeg-v4-route-lite-first-v1', agy: 'agy-image-full-frame-v4-nb3-v1' } as const;
const CAPS = [100_000, 150_000, 150_001, 200_000, 500_000] as const;
const ROUTES = CAPS.flatMap(cap => (['openai', 'gemini'] as const).map(provider => ({ cap, provider })));

type Patch = Readonly<{ id: string; prompt: string; crop?: true; part?: string }>;
const WHOLE_EDIT: Patch = { id: 'l-1', prompt: PROMPT };
const CROP_EDIT: Patch = { id: 'l-1', prompt: 'Remove the cable', crop: true };
const layer = ({ id, prompt, crop, part = 'whole-photo' }: Patch) => ({
  id, kind: 'patch' as const, where: { part }, detail: 'none' as const,
  source: { generative: { prompt, refs: [], ...(crop ? { kind: 'remove' as const } : {}) } },
});

function fixture({ cap, provider }: { cap: number; provider: Provider }, plan: readonly Patch[] = [WHOLE_EDIT], marked = 4, extra: Partial<GeneralImageTaskInput> = {}) {
  let edits = 0;
  const answer = (request: GeneralImageModelRequest) => {
    const mode = request.layerProgram?.mode;
    if (mode === 'review') return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Looks real.' });
    if (mode === 'diff') return generalImageTestTurn(request, {
      kind: 'layer-program-diff', queries: [], removeLayerIds: plan.map(({ id }) => id), reframe: null, keepReframe: true, upsertPost: [], summary: 'Again',
      intent: [{ id: 'int-9', say: PROMPT, layerId: 'l-9' }], upsertPre: [layer({ id: 'l-9', prompt: `${PROMPT}, deeper red.` })],
    });
    return generalImageTestTurn(request, {
      kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: 'Paid edit',
      intent: [{ id: 'int-1', say: PROMPT, layerId: plan.at(-1)!.id }], pre: plan.map(layer),
    });
  };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner',
      providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService: { provider, model: 'image', maxCostMicrosPerCall: cap, executionRevision: REVISION[provider] },
      generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    })),
    propose: vi.fn(async request => answer(request)),
    experiment: vi.fn(),
    imageEdit: vi.fn(async request => {
      edits += 1;
      const shade = 120 + 20 * edits;
      return { pixels: pixels(at => at < 4 ? [shade, 120, 120, 120] : [120, 120, 120, 120]), summary: 'Draft', measurements: {}, chargedMicros: 47_000, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros };
    }),
    cancel: vi.fn(async () => undefined),
  };
  const binding = { documentId: 'doc-1', revision: 1, generation: 1 };
  const input: GeneralImageTaskInput = {
    candidateCount: 1, goal: 'Generate realistic contents behind the locker glass.', assets: [source, ...(marked ? [maskOf(marked)] : [])],
    ...(marked ? { areaEdit: true, areaOrigin: 'person' as const } : {}),
    binding, sourceKey: 'src-1', sharePreviews: true, maxImageCostMicros: 5_000_000, maxModelCostMicros: 5_000_000, ...extra,
  };
  const capture: GeneralImageCapture = { binding, asset: source, sourceKey: 'src-1' };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => capture), publish: vi.fn() };
  let seq = 0;
  const makeController = (options: Partial<Parameters<typeof createGeneralImageTaskController>[2]> = {}) => createGeneralImageTaskController(worker, canvas, {
    ...options,
    createTaskId: () => `task-${String(++seq)}`,
    createPreview: async (preview, assetId, role) => ({ assetId, role, width: preview.width, height: preview.height, dataUrl: 'data:image/png;base64,AA==' }),
  });
  /** One word per call that left, in order: what the image service was given. */
  const sent = () => vi.mocked(worker.imageEdit).mock.calls.map(([request]) => request.cropOnly === true ? 'crop' : 'whole');
  const holds = () => vi.mocked(worker.imageEdit).mock.calls.map(([request]) => request.maxCostMicros);
  return { worker, input, sent, holds, makeController, answer };
}
/** The upper half of the photo is a part the engine found by itself. */
function shelfScene() {
  const size = { width: W, height: H }, whole = new Uint8Array(W * H).fill(255), half = whole.map((value, at) => at < W ? value : 0);
  const atlas: PartAtlas = {
    workingSize: size, nativeSize: size, isReliable: () => true, listPicks: () => [1], listParts: () => ['shelf', 'whole-photo'],
    getMask: ref => 'part' in ref && ref.part === 'whole-photo' ? whole : half,
  };
  const scene: LayerProgramWireScene = {
    native: size, working: size, backdrop: 'uncertain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false, generativeEditAvailable: true,
    parts: [{ pick: 1, id: 'shelf', kind: 'object', label: 'Shelf', box: { left: 0, top: 0, right: 10000, bottom: 5000 }, reliable: true }],
  };
  return { scene, atlas };
}
const withGraphic: Partial<GeneralImageTaskInput> = {
  assets: [source, maskOf(4), graphic],
  approvedImageReferences: [{ assetId: graphic.id, purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, disclosed: true }],
};
type Controller = ReturnType<typeof createGeneralImageTaskController>;
const asks = (controller: Controller) => controller.getSnapshot().question?.text === PIXEL_LOCK_COPY.wholePhotoHoldHeadline;
const settled = (controller: Controller) => vi.waitFor(() => expect(['planning', 'experimenting', 'reviewing']).not.toContain(controller.getSnapshot().phase));

describe('a turn started for a marked area', () => {
  it.each(ROUTES)('stops before a first call that is the whole photo, once, and sends on its own yes ($provider, $cap)', async route => {
    const f = fixture(route), controller = f.makeController();
    try {
      await controller.start(f.input);
      expect(f.sent()).toEqual([]);
      expect(asks(controller)).toBe(true);
      expect(controller.getSnapshot()).toMatchObject({ phase: 'needs-input', imageCostMicros: 0, imageHeldMicros: 0 });
      await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      expect(asks(controller)).toBe(false);
      expect(f.sent()).toEqual(['whole']);
      expect(f.holds()).toEqual([route.cap]);
    } finally { controller.dispose(); }
  });

  it.each(ROUTES)('sends a crop of the area with no question ($provider, $cap)', async route => {
    const f = fixture(route, [CROP_EDIT]), controller = f.makeController();
    try {
      await controller.start(f.input);
      expect(asks(controller)).toBe(false);
      expect(f.sent()).toEqual(['crop']);
      expect(f.holds()).toEqual([Math.min(route.cap, 150_000)]);
    } finally { controller.dispose(); }
  });

  // The second call takes the slot a ticked reference declares, which holds up to $0.20: dearer calls never go at all.
  it.each(ROUTES)('a second call that is the whole photo waits for the click too ($provider, $cap)', async route => {
    const f = fixture(route, [CROP_EDIT, { id: 'l-2', prompt: PROMPT }], 4, withGraphic), controller = f.makeController();
    try {
      await controller.start(f.input);
      expect(f.sent()).toEqual(['crop']);
      expect(asks(controller)).toBe(route.cap <= 200_000);
      if (!asks(controller)) return;
      await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      expect(asks(controller)).toBe(false);
      // The crop already paid for is not bought again.
      expect(f.sent()).toEqual(['crop', 'whole']);
    } finally { controller.dispose(); }
  });

  it.each(ROUTES)('an answer to another question, or a direction sent meanwhile, is not that click ($provider, $cap)', async route => {
    for (const way of ['answer', 'steer'] as const) {
      const f = fixture(route), controller = f.makeController();
      try {
        if (way === 'answer') vi.mocked(f.worker.propose).mockImplementationOnce(async request =>
          generalImageTestTurn(request, { kind: 'question', question: 'Which shelf?', options: ['Top', 'Bottom'] }));
        if (way === 'steer') vi.mocked(f.worker.propose).mockImplementationOnce(async request => { expect(controller.steer('Generate a deeper red apple here')).toBe('queued'); return f.answer(request); });
        await controller.start(f.input);
        if (way === 'answer') {
          expect(controller.getSnapshot().question?.text).toBe('Which shelf?');
          await controller.answer('Top');
        }
        await settled(controller);
        expect({ way, sent: f.sent(), asked: asks(controller) }).toEqual({ way, sent: [], asked: true });
      } finally { controller.dispose(); }
    }
  });

  it.each(ROUTES)('resuming a held turn is not that click ($provider, $cap)', async route => {
    const f = fixture(route, [CROP_EDIT]), controller = f.makeController();
    try {
      controller.setPace('each-candidate');
      const run = controller.start(f.input);
      await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('held'));
      controller.setPace('until-accepted');
      await controller.resume();
      await run;
      expect(controller.steer('Generate a deeper red apple here')).toBe('started');
      await settled(controller);
      expect(f.sent()).toEqual(['crop']);
      expect(asks(controller)).toBe(true);
    } finally { controller.dispose(); }
  });

  it.each(ROUTES)('a correction, and Continue after a stop, keep the promise ($provider, $cap)', async route => {
    const f = fixture(route, [CROP_EDIT]), controller = f.makeController();
    try {
      await controller.start(f.input);
      expect(f.sent()).toEqual(['crop']);
      expect(controller.steer('Generate a deeper red apple here')).toBe('started');
      await settled(controller);
      expect(f.sent()).toEqual(['crop']);
      expect(asks(controller)).toBe(true);
    } finally { controller.dispose(); }
    const g = fixture(route), stopped = g.makeController();
    try {
      await stopped.start(g.input);
      stopped.stop();
      await stopped.continueAssignment!(null);
      await settled(stopped);
      expect(g.sent()).toEqual([]);
      expect(asks(stopped)).toBe(true);
      // Its yes is for that run: a correction is a new one, and asks again.
      await stopped.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      expect(g.sent()).toEqual(['whole']);
      expect(stopped.steer('Generate a deeper red apple here')).toBe('started');
      await settled(stopped);
      expect(g.sent()).toEqual(['whole']);
      expect(asks(stopped)).toBe(true);
      await stopped.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      expect(g.sent()).toEqual(['whole', 'whole']);
    } finally { stopped.dispose(); }
  });

  it.each(ROUTES)('one yes covers the automatic retry of that call ($provider, $cap)', async route => {
    const f = fixture(route), controller = f.makeController();
    vi.mocked(f.worker.imageEdit).mockImplementationOnce(async () => {
      throw new GeneralImageImageServiceError('unknown', 'sent', undefined, undefined, { chargedMicros: 0, costStatus: 'actual', reservedMicros: route.cap });
    });
    try {
      await controller.start(f.input);
      expect(f.sent()).toEqual([]);
      await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      expect(asks(controller)).toBe(false);
      expect(new Set(f.sent())).toEqual(new Set(['whole']));
    } finally { controller.dispose(); }
  });

  it.each(ROUTES)('a mark over the whole photo is still a mark, in a follow-up too ($provider, $cap)', async route => {
    const f = fixture(route, [WHOLE_EDIT], W * H), controller = createGeneralImageFollowupController(() => f.makeController(), { capture: vi.fn(), publish: vi.fn() } as never);
    try {
      await controller.start(f.input);
      expect(asks(controller)).toBe(true);
      await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldLeaveOption);
      expect(f.sent()).toEqual([]);
      await controller.continueAssignment!('Generate a deeper red apple here');
      await settled(controller);
      expect(f.sent()).toEqual([]);
      expect(controller.getSnapshot().phase).toBe('needs-input');
    } finally { controller.dispose(); }
  });

  it.each(ROUTES)('a turn with no marked area is not asked ($provider, $cap)', async route => {
    const f = fixture(route, [WHOLE_EDIT], 0), controller = f.makeController();
    try {
      await controller.start(f.input);
      expect(asks(controller)).toBe(false);
    } finally { controller.dispose(); }
  });
});

it.each([{ cap: 100_000, provider: 'openai' }, { cap: 1, provider: 'agy' }] as const)('the last step before the worker refuses, unreserved, a whole photo that no route asked for ($provider)', async route => {
  const f = fixture(route), controller = f.makeController();
  const service = (await f.worker.status(new AbortController().signal)).imageService;
  const consent = createWholePhotoConsent({ input: () => f.input, service: () => service, turn: () => 'task-1:0' });
  let view = { ...controller.getSnapshot(), assignmentId: 'assignment-1', taskId: 'task-1' };
  const spend = createGeneralImageSpendLedger(f.worker, {
    view: () => view, set: partial => { view = { ...view, ...partial, assignmentId: 'assignment-1', taskId: 'task-1' }; },
    disposed: () => false, hasSharedAllowance: () => false, now: Date.now, journal: vi.fn(), needsWholePhotoClick: consent.needsClick,
  });
  const send = (cropOnly: boolean) => spend.dispatchImageEdit({
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: PROMPT, source, mask: maskOf(4), ...(service ? { imageService: service } : {}), maxCostMicros: route.cap, ...(cropOnly ? { cropOnly } : {}),
  }, { signal: new AbortController().signal, live: () => true, begin: vi.fn(), end: vi.fn(), onDelivered: result => result.pixels });
  try {
    spend.startAssignment(1_000_000, false, ['regional']);
    spend.planTurn(route.cap, 1_000_000);
    await expect(send(false)).rejects.toBeInstanceOf(WholePhotoConsentRequiredError);
    expect(f.sent()).toEqual([]);
    expect(spend.state).toMatchObject({ imageHeldMicros: 0, turnPaidImageCalls: 0 });
    await send(true);
    consent.agree();
    // A whole photo on Gemini holds too much to be a later call of the turn; agy's small hold must not make it one.
    if (route.provider === 'agy') await expect(send(false)).rejects.not.toBeInstanceOf(WholePhotoConsentRequiredError);
    else await send(false);
    expect(f.sent()).toEqual(route.provider === 'agy' ? ['crop'] : ['crop', 'whole']);
  } finally { spend.dispose(); controller.dispose(); }
});

it('the Send card promises the separate click for every service', () => {
  for (const { cap, provider } of ROUTES) {
    const service = { provider, model: 'image', maxCostMicrosPerCall: cap, executionRevision: REVISION[provider] };
    expect(wholePhotoRoute(service)).toBe('asks-first');
    // An area the engine found: only a call that holds more than any slot of the turn asks.
    expect(wholePhotoRoute(service, true)).toBe(cap > 200_000 ? 'asks-first' : 'sent-without-asking');
  }
  const gemini = { provider: 'gemini', model: 'image', maxCostMicrosPerCall: 500_000, executionRevision: 'gemini-image-jpeg-v4' };
  // Held below its whole-photo minimum it sends none, but an extended canvas can still make a crop show the whole photo.
  expect([wholePhotoRoute(gemini), wholePhotoRoute(gemini, true)]).toEqual(['asks-first', 'never']);
});

describe('work with no area the person marked', () => {
  /** What main does: only a call that holds more than was shown asks, and its words name no marked area. */
  const asMain = (cap: number) => cap > 150_000;
  it.each(ROUTES)('an area the engine found adds no click ($provider, $cap)', async route => {
    const f = fixture(route, [WHOLE_EDIT], 4, { areaOrigin: 'engine' }), controller = f.makeController();
    try {
      await controller.start(f.input);
      expect({ asked: asks(controller), sent: f.sent() }).toEqual(asMain(route.cap) ? { asked: true, sent: [] } : { asked: false, sent: ['whole'] });
      expect(JSON.stringify(controller.getSnapshot().question ?? '')).not.toMatch(/marked area/iu);
    } finally { controller.dispose(); }
  });

  // The Gemini route stops here because the call holds $1.50. agy holds next to nothing and must stop all the same.
  it.each([2, 3, 5])('agy asks before anything but a crop of an area the engine found leaves (%i of 8 pixels)', async count => {
    const f = fixture({ cap: 1, provider: 'agy' }, [WHOLE_EDIT], count, { areaOrigin: 'engine' }), controller = f.makeController();
    try {
      await controller.start(f.input);
      expect({ asked: asks(controller), sent: f.sent() }).toEqual({ asked: true, sent: [] });
      expect(JSON.stringify(controller.getSnapshot().question ?? '')).not.toMatch(/marked area/iu);
      await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      expect({ asked: asks(controller), sent: f.sent() }).toEqual({ asked: false, sent: ['whole'] });
    } finally { controller.dispose(); }
    const agy = { provider: 'agy', model: 'image', maxCostMicrosPerCall: 1, executionRevision: REVISION.agy };
    expect(wholePhotoRoute(agy, true)).toBe('asks-first');
  });

  it.each(ROUTES)('an area with no recorded origin is read as the person\'s mark ($provider, $cap)', async route => {
    const f = fixture(route, [WHOLE_EDIT], 4, { areaOrigin: undefined }), controller = f.makeController();
    try {
      await controller.start(f.input);
      expect({ asked: asks(controller), sent: f.sent() }).toEqual({ asked: true, sent: [] });
    } finally { controller.dispose(); }
  });

  it.each([100_000, 150_000])('Try again sends as the first request did (openai, %i)', async cap => {
    const f = fixture({ cap, provider: 'openai' }, [{ ...WHOLE_EDIT, part: 'shelf' }], 0, { goal: 'Generate a deeper red apple.' });
    const canvas = { capture: vi.fn(async () => ({ binding: f.input.binding, asset: source, sourceKey: 'src-1' })), publish: vi.fn() };
    const controller = createGeneralImageFollowupController(() => f.makeController({ layerProgramHooks: { buildSceneAndAtlas: shelfScene } }), canvas as never);
    try {
      await controller.start(f.input);
      await settled(controller);
      if (controller.getSnapshot().question?.canAuthorizeWholePhoto) { await controller.authorizeWholePhoto!(); await settled(controller); }
      const before = f.sent().length;
      expect(before).toBeGreaterThan(0);
      await generalImageFollowups(controller)!.send('Try again');
      await settled(controller);
      expect(asks(controller)).toBe(false);
      expect(f.sent()).toHaveLength(before + 1);
    } finally { controller.dispose(); }
  });
});

describe('the share of the photo belongs to the picture that is sent', () => {
  const opaque = (shade: number): GeneralImageAsset => ({ ...source, ...pixels(() => [shade, 120, 120, 255]) });
  const markedCrop = (shade: number, share: number) => rememberPhotoShare(opaque(shade), share);

  it.each([[0.95, true], [0.25, false]])('a crop that shows %d of the photo asks: %s', async (share, asked) => {
    for (const cap of [100_000, 150_000]) {
      const f = fixture({ cap, provider: 'openai' }, [WHOLE_EDIT], 4, { assets: [markedCrop(120, share), maskOf(4)] }), controller = f.makeController();
      try {
        await controller.start(f.input);
        expect({ cap, asked: asks(controller), sent: f.sent().length }).toEqual({ cap, asked, sent: asked ? 0 : 1 });
      } finally { controller.dispose(); }
    }
  });

  it('Continue that captures the whole photo does not keep the old crop\'s share', async () => {
    const f = fixture({ cap: 150_000, provider: 'openai' }, [WHOLE_EDIT], 4, { assets: [markedCrop(120, 0.5625), maskOf(4)] });
    const canvas = { capture: vi.fn(async () => ({ binding: f.input.binding, asset: opaque(90), sourceKey: 'src-1' })), publish: vi.fn() };
    const controller = createGeneralImageFollowupController(() => createGeneralImageTaskController(f.worker, canvas as never, {
      createPreview: async (preview, assetId, role) => ({ assetId, role, width: preview.width, height: preview.height, dataUrl: 'data:image/png;base64,AA==' }),
    }), canvas as never);
    try {
      await controller.start(f.input);
      await settled(controller);
      expect(f.sent()).toHaveLength(1);
      controller.stop();
      await controller.continueAssignment!(null);
      await settled(controller);
      expect(asks(controller)).toBe(true);
      await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      await settled(controller);
      expect(f.sent()).toHaveLength(2);
      await generalImageFollowups(controller)!.send('Undo');
      await generalImageFollowups(controller)!.send('Generate a deeper red apple here');
      await settled(controller);
      expect(asks(controller)).toBe(true);
      expect(f.sent()).toHaveLength(2);
    } finally { controller.dispose(); }
  });

  it.each([100_000, 150_000])('an area marked at the question keeps its small share through Try again (%i)', async cap => {
    const f = fixture({ cap, provider: 'openai' }, [{ ...WHOLE_EDIT, part: 'shelf' }], 0, { goal: 'Generate a deeper red apple.' });
    const wide = () => { const { scene, atlas } = shelfScene(); return { scene, atlas: { ...atlas, getMask: () => new Uint8Array(W * H).fill(255) } }; };
    const canvas = { capture: vi.fn(async () => ({ binding: f.input.binding, asset: source, sourceKey: 'src-1' })), publish: vi.fn() };
    const controller = createGeneralImageFollowupController(() => f.makeController({ layerProgramHooks: { buildSceneAndAtlas: wide } }), canvas as never);
    try {
      await controller.start(f.input);
      await settled(controller);
      const view = controller.getSnapshot();
      expect(view.question?.needsArea).toBe(true);
      const capture = {
        binding: f.input.binding, sourceKey: 'src-1', asset: markedCrop(120, 0.25), selectionMask: { ...maskOf(4), id: 'selection' }, canonicalRegionKey: 'r-1', areaOrigin: 'person',
        canonicalRegion: { width: 8, height: 4, alpha8: Uint8Array.from({ length: 32 }, (_, at) => at < 4 ? 255 : 0), editablePixels: 4 },
        areaEdit: { documentWidth: 8, documentHeight: 4, cropRect: { x: 0, y: 0, width: 4, height: 2 }, maskBounds: { x: 0, y: 0, width: 4, height: 1 }, requestWidth: 4, requestHeight: 2 },
      };
      await controller.answer(PIXEL_LOCK_COPY.markedAreaAnswer, [], { taskId: view.taskId!, intentRevision: view.intentRevision, capture } as never);
      await vi.waitFor(() => expect(f.sent()).toHaveLength(1));
      await settled(controller);
      await generalImageFollowups(controller)!.send('Try again');
      await settled(controller);
      expect(asks(controller)).toBe(false);
      expect(f.sent()).toHaveLength(2);
    } finally { controller.dispose(); }
  });
});

it.each(['names-local-file', 'unchecked-send'] as const)('sends a picture request refused as %s once, and says why', async reason => {
  const { worker, input, sent, makeController } = fixture({ cap: 1, provider: 'agy' }, [CROP_EDIT], 4);
  const message = GENERAL_IMAGE_SERVICE_FAILURE_COPY[reason];
  const receipt = { chargedMicros: 0, costStatus: 'reported' as const, reservedMicros: 1, usageStatus: 'no-charge-reported' as const };
  vi.mocked(worker.imageEdit).mockImplementation(async () => {
    throw reason === 'names-local-file' ? new GeneralImageImageServiceError('input', 'notSent', undefined, reason) : new GeneralImageImageServiceError('invalid', 'sent', undefined, reason, receipt);
  });
  const controller = makeController();
  await controller.start(input);
  await settled(controller);
  expect(sent()).toEqual(['crop']);
  expect(JSON.stringify(controller.getSnapshot())).toContain(message);
});

const AGY_RECEIPT = { chargedMicros: 0, costStatus: 'reported' as const, reservedMicros: 1, usageStatus: 'no-charge-reported' as const };
it.each([
  ['agy-used-up', 'notSent', 'quota'], ['agy-used-up', 'sent', 'quota'], ['agy-no-room', 'notSent', 'no-room'], ['agy-no-room', 'sent', 'no-room'],
] as const)('says at the end of the turn why agy made no picture (%s, %s), and asks once', async (reason, dispatch, why) => {
  const { worker, input, sent, makeController } = fixture({ cap: 1, provider: 'agy' }, [CROP_EDIT], 4);
  vi.mocked(worker.imageEdit).mockImplementation(async () => {
    throw dispatch === 'sent' ? new GeneralImageImageServiceError('rate', dispatch, undefined, reason, AGY_RECEIPT, { provider: 'agy', reason: why }) : new GeneralImageImageServiceError('rate', dispatch, undefined, reason);
  });
  const controller = makeController();
  await controller.start(input);
  await settled(controller);
  const view = controller.getSnapshot();
  expect(sent()).toEqual(['crop']);
  expect(view.notice).toMatchObject({ kind: 'image-provider-refused', text: expect.stringContaining(GENERAL_IMAGE_SERVICE_FAILURE_COPY[reason]) as string });
  // The Power screen says the same sentence while it stands.
  expect(usePictureRest.getState().rest).toEqual({ provider: 'agy', text: GENERAL_IMAGE_SERVICE_FAILURE_COPY[reason] });
  expect(JSON.stringify(view)).not.toContain('The image service could not complete the request.');
});

it('a picture from a service ends what the Power screen says it answered last', async () => {
  const f = fixture({ cap: 150_000, provider: 'gemini' }, [CROP_EDIT], 4);
  vi.mocked(f.worker.imageEdit).mockImplementationOnce(async () => {
    throw new GeneralImageImageServiceError('rate', 'sent', undefined, undefined, { chargedMicros: 0, costStatus: 'reported', reservedMicros: 150_000, usageStatus: 'not-billed-provider-docs' }, { provider: 'gemini', reason: 'quota' });
  });
  const refused = f.makeController();
  await refused.start(f.input);
  await settled(refused);
  expect(usePictureRest.getState().rest).toMatchObject({ provider: 'gemini' });
  const next = f.makeController();
  await next.start(f.input);
  await settled(next);
  expect(f.sent()).not.toHaveLength(0);
  expect(usePictureRest.getState().rest).toBeNull();
});

it.each([['agy-no-picture', 'sent'], ['agy-too-soft', 'notSent']] as const)('says why in the turn’s own words, with no refusal by the service (%s)', async (reason, dispatch) => {
  const { worker, input, makeController } = fixture({ cap: 1, provider: 'agy' }, [CROP_EDIT], 4);
  vi.mocked(worker.imageEdit).mockImplementation(async () => {
    throw new GeneralImageImageServiceError('invalid', dispatch, undefined, reason, dispatch === 'sent' ? AGY_RECEIPT : undefined);
  });
  const controller = makeController();
  await controller.start(input);
  await settled(controller);
  const view = controller.getSnapshot();
  expect(JSON.stringify(view)).toContain(GENERAL_IMAGE_SERVICE_FAILURE_COPY[reason]);
  expect(view.notice?.kind).not.toBe('image-provider-refused');
});
