import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageSpendLedger } from '@/automationRuntime/generalImage/generalImageSpendLedger';
import { initialGeneralImageTaskView } from '@/automationRuntime/generalImage/generalImageTaskView';
import { runLayerProgramFlow } from '@/automationRuntime/generalImage/layerProgramFlow';
import { createPaidPatchCache } from '@/automationRuntime/generalImage/paidPatchCache';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { createGeneralImageWorkerClient, GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/automation/generalImage/client';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { Layer, PartAtlas, PixelRect } from '@/lib/automation/generalImage/layerProgramTypes';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { declaredExtraPaidSlots, mayDispatchPaidCallThisTurn, nearMissSlotFits } from '@/lib/automation/generalImage/paidTurnCalls';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageServiceRequest } from '@/lib/automation/generalImage/protocol';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { generativeSourcePlugin } from '@/lib/automation/generalImage/sources/generativeSource';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import { GENERAL_IMAGE_PROTOCOL as version, type GeneralImagePixels, type GeneralImageServiceRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { askSetEngineWorker } from '@/ui/automation/agentRun/creative/partner/askSetEngineCanvas';
import { GENERAL_IMAGE_TEST_POLICY as policy, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { attemptsOf, REGIONAL, replay, STICKER_PROMPT, syntheticScene } from '@/test/secondTryReplay';
import { createGeminiFullFrameImageService } from './geminiImageService';
import { ImageServiceFailure } from './imageServiceFailure';
import { createOpenAIImageService } from './openAIImageService';
import { createGeneralImageWorkerService, type GeneralImageWorkerService } from './service';

// Every way an automatic second draft can start, from the real flow and spend ledger over HTTP to the real engine and provider
// adapter. Only the provider is a fake, and it keeps what it is sent. The device's own repeat check is given its weakest
// setting (`zone`), so what stops a repeat here is the engine.
const origin = 'http://127.0.0.1:38483';
const token = 'e'.repeat(64);
const TASK = 'near-miss-replay';
const MODEL = 'gemini-nano-banana-3';
const signal = new AbortController().signal;

const services: GeneralImageWorkerService[] = [];
const tempDirs: string[] = [];
afterEach(async () => {
  while (services.length > 0) await services.pop()!.close();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = createServer().once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const address = probe.address();
    probe.close(() => address && typeof address !== 'string' ? resolve(address.port) : reject(new Error('No port.')));
  });
});

/** What decides the picture in a posted request, written out here on its own terms: everything except how it is delivered. */
async function pictureOf(init: RequestInit): Promise<string> {
  if (typeof init.body === 'string') return init.body;
  const form = await new Response(init.body, { headers: init.body instanceof Blob ? { 'Content-Type': init.body.type } : {} }).formData();
  let picture = '';
  for (const [name, value] of form.entries()) {
    if (name === 'stream' || name === 'partial_images') continue;
    picture += `${name}=${typeof value === 'string' ? value : Buffer.from(await value.arrayBuffer()).toString('base64')}|`;
  }
  return picture;
}

interface EngineOptions {
  readonly ledgerPath?: string;
  readonly port?: number;
  readonly allowanceMicros?: number;
  readonly skipOpenTask?: boolean;
  readonly onPost?: (index: number) => 'ok' | 'http-500' | 'empty-reply';
}

async function engine(
  provider: 'gemini' | 'openai',
  source: GeneralImageServiceRequest['source'],
  clean: GeneralImagePixels,
  marked: boolean,
  opts: EngineOptions = {},
) {
  const pictures: string[] = [];
  let postIndex = 0;
  const fetcher: typeof fetch = async (_url, init) => {
    if (init?.method !== 'POST') return Response.json({ models: [{ name: `models/${MODEL}` }], data: [{ id: 'gpt-image-1' }] });
    const index = postIndex++;
    pictures.push(await pictureOf(init));
    const mode = opts.onPost?.(index) ?? 'ok';
    if (mode === 'http-500') return new Response('{}', { status: 500 });
    if (mode === 'empty-reply') {
      return Response.json({
        id: 'empty-1',
        model: MODEL,
        status: 'incomplete',
        steps: [],
        usage: { total_input_tokens: 120, input_tokens_by_modality: [{ modality: 'TEXT', tokens: 20 }, { modality: 'IMAGE', tokens: 100 }], total_output_tokens: 0 },
      });
    }
    return new Response('{}', { status: 400 });
  };
  const adapter = provider === 'openai' ? createOpenAIImageService({ apiKey: 'fixture-key', fetcher, maxCostMicrosPerCall: 500_000 })
    : createGeminiFullFrameImageService({ model: MODEL, apiKey: 'fixture-key', maxCostMicrosPerCall: 1_500_000, fetcher, allowApprovedReference: true });
  const imageService = (await adapter.status(signal))!;
  const port = opts.port ?? await freePort();
  const unexpected = async () => { throw new Error('Unexpected compute'); };
  const svc = createGeneralImageWorkerService({
    // The spending record stays in memory unless ledgerPath is set: its file lock is a port picked from the path.
    port, origin, token,
    ...(opts.ledgerPath ? { reservationLedgerPath: opts.ledgerPath } : {}),
    backend: {
      status: async () => ({ version, workerId: 'routes', runtime: 'ready', provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService }),
      // The fake provider only keeps requests; once one is posted, the clean picture stands in for its reply unless a specific failure was staged.
      imageEdit: (request, editSignal, onPartial) => adapter.imageEdit(request, editSignal, onPartial).catch((error: unknown) => {
        if (!(error instanceof ImageServiceFailure) || error.dispatch !== 'sent') throw error;
        if (error.receipt?.upstreamFailure?.httpStatus === 500 || error.diagnostic?.reason === 'response-envelope') throw error;
        return { pixels: clean, summary: 'Edited', measurements: {}, chargedMicros: 40_000, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros,
          usage: { textInputTokens: 120, imageInputTokens: 258, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 } };
      }),
      propose: async request => generalImageTestTurn(request, { kind: 'question', question: 'Ready?', options: [] }),
    },
    runner: { available: async () => true, experiment: unexpected, cancel: async () => undefined },
  });
  await svc.listen();
  services.push(svc);
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set('Origin', origin);
    return realFetch(String(input).replace(GENERAL_IMAGE_WORKER_ORIGIN, `http://127.0.0.1:${port}`), { ...init, headers });
  });
  const client = createGeneralImageWorkerClient(`${GENERAL_IMAGE_WORKER_ORIGIN}/#${token}`);
  const { width, height } = source;
  const permission = { id: 'mask', name: 'Mask', role: 'mask' as const, ...encodeGeneralImagePixels(width, height, new Uint8Array(width * height * 4).fill(255))! };
  const allowance = opts.allowanceMicros ?? 9_000_000;
  const openTask = async (taskId = TASK, assignmentId = 'assignment-1', allowanceMicros = allowance) => {
    await client.propose({
      version, taskId, assignmentId, assignmentAllowanceMicros: allowanceMicros, intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId,
      routing: { route: 'routine', reason: 'routine' }, goal: 'Remove the cable.', maxModelCostMicros: 500_000, maxImageCostMicros: allowanceMicros,
      assets: [source, permission].map(({ id, name, role }) => ({ id, name, role, width, height })), journal: [], previews: [], planAllowed: true, feedback: '',
      previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [],
      imageServicesAllowed: true, imageService, requirements: [{ id: 'req-1', text: 'Remove the cable.', status: 'open' }], step: 1,
    }, signal);
  };
  if (!opts.skipOpenTask) await openTask();
  // Every request names the area as the person's, which keeps the engine's separate people check out of this test.
  const fields: Partial<GeneralImageServiceRequest> = { source, imageService, maskOrigin: 'person', quality: 'low', ...(marked ? { framedInput: {
    transform: { source: { width, height }, output: { width, height }, centerX: width / 2, centerY: height / 2, scale: 1, rotation: 0 },
    padding: null, expandsCanvas: false, permission,
  } as GeneralImageServiceRequest['framedInput'] } : {}) };
  return { svc, client, pictures, fields, port, openTask };
}

function rectMask(width: number, height: number, rect: PixelRect) {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) {
    rgba.fill(255, (y * width + x) * 4, (y * width + x) * 4 + 4);
  }
  return { id: 'mask', name: 'Mask', role: 'mask' as const, ...encodeGeneralImagePixels(width, height, rgba)! };
}

function rectSoftZone(width: number, height: number, rect: PixelRect): GeneralImagePixels {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) {
    rgba[(y * width + x) * 4] = 255;
  }
  return encodeGeneralImagePixels(width, height, rgba)!;
}

interface Route { readonly name: string; readonly size?: { width: number; height: number }; readonly graphic?: boolean; readonly allowance?: number; readonly marked?: boolean; readonly set?: boolean; readonly seeThrough?: boolean }
const ROUTES: readonly Route[] = [
  { name: 'ordinary' },
  { name: 'approved graphic', graphic: true, marked: true },
  { name: 'approved graphic, allowance for one extra call', graphic: true, marked: true, allowance: 2 * REGIONAL + 50_000 },
  { name: 'marked area', marked: true },
  { name: 'set', marked: true, set: true, size: { width: 1024, height: 480 } },
  { name: 'small photo', marked: true, size: { width: 1024, height: 480 } },
  { name: 'approved graphic, small photo', graphic: true, marked: true, size: { width: 1024, height: 480 } },
  { name: 'approved graphic, small photo, allowance for one extra call', graphic: true, marked: true, size: { width: 1024, height: 480 }, allowance: 2 * REGIONAL + 50_000 },
  { name: 'see-through patch', marked: true, seeThrough: true },
];

describe('no automatic second draft buys the same picture twice, and Try Again always goes out', () => {
  it.each(ROUTES.flatMap(route => (['gemini', 'openai'] as const).flatMap(provider => [true, false].map(partials => [route.name, provider, partials, route] as const))))(
    '%s, %s, partial pictures %s', async (_name, provider, partials, route) => {
      const size = route.size ?? { width: 1024, height: 1024 };
      const mark = { x: (size.width >> 1) - 20, y: (size.height >> 1) - 12, width: 40, height: 24 };
      const scene = syntheticScene(size, mark);
      if (route.seeThrough) for (let y = mark.y + 2; y < mark.y + 12; y++) for (let x = mark.x + 2; x < mark.x + 12; x++) scene.source.data[(y * size.width + x) * 4 + 3] = 0;
      const { client, pictures, fields } = await engine(provider, { id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(size.width, size.height, scene.source.data)! },
        encodeGeneralImagePixels(size.width, size.height, scene.paidClean.data)!, route.marked === true);
      const worker = route.set ? askSetEngineWorker(client, async () => true) : client;
      const listener = () => undefined;
      const edit = (request: GeneralImageServiceRequest, shown: boolean, options?: Parameters<GeneralImageWorkerPort['imageEdit']>[4]) =>
        worker.imageEdit(request, signal, shown ? listener : undefined, shown ? listener : undefined, options);
      const { outcome, requests, imageEdit } = await replay(scene, {
        first: 'lost', secondLoses: true, ...(route.graphic ? { graphic: true } : {}), ...(route.allowance ? { allowance: route.allowance } : {}),
        ...(route.marked ? { permission: new Uint8Array(size.width * size.height).fill(255) } : {}),
        engine: { fields, imageEdit: (request, _signal, _partial, _dispatch, options) => edit(request, partials, options) },
      });
      expect(requests, attemptsOf(outcome)).toHaveLength(2);
      expect(imageEdit.mock.calls.map(call => call[4])).toEqual([{ run: '0-1' }, { refuseRepeat: true, run: '0-1' }]);
      expect(pictures.length).toBeGreaterThan(0);
      expect(new Set(pictures).size).toBe(pictures.length);

      // The same request as a second try in the same run is refused although the other setting for partial pictures would change its body.
      const sent = pictures.length, again = { ...requests[0]!, maxCostMicros: 500_000 };
      for (const shown of [partials, !partials]) {
        await expect(edit(again, shown, { refuseRepeat: true, run: '0-1' })).rejects.toMatchObject({ dispatch: 'notSent', reason: 'repeated-request' });
      }
      expect(pictures).toHaveLength(sent);
      // Try Again: the same request without the mark (and in a new explicit run) is sent each time.
      for (const shown of [partials, !partials]) await edit(again, shown, { run: '0-2' });
      expect(pictures).toHaveLength(sent + 2);
    }, 60_000);
});

describe('per-run repeat memory across retries, graphics, Try Again, new turns and restarts', () => {
  it.each(['http-500', 'graphic'] as const)(
    'two edits in one run: retrying the second edit (%s) never clears the first, so the removal second draft is still refused',
    async retryKind => {
      // For the graphic print (needs >= 512 px a side for NB3's tagged-mask window), put a see-through patch inside the
      // removal mark so NB3 falls back to the word-described box on the removal while posting a real graphic print on Edit 2.
      const size = retryKind === 'graphic' ? { width: 1024, height: 600 } : { width: 1024, height: 480 };
      const mark: PixelRect = retryKind === 'graphic' ? { x: 760, y: 280, width: 40, height: 24 } : { x: 492, y: 228, width: 40, height: 24 };
      const stickerBox: PixelRect = { x: 100, y: 100, width: 40, height: 24 };
      const scene = syntheticScene(size, mark);
      if (retryKind === 'graphic') {
        for (let y = mark.y + 2; y < mark.y + 12; y++) for (let x = mark.x + 2; x < mark.x + 12; x++) {
          scene.source.data[(y * size.width + x) * 4 + 3] = 0;
        }
      }
      const sourceAsset = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(size.width, size.height, scene.source.data)! };
      const clean = encodeGeneralImagePixels(size.width, size.height, scene.paidClean.data)!;
      const { client, pictures, fields } = await engine('gemini', sourceAsset, clean, true, {
        onPost: index => index === 1 ? 'http-500' : 'ok',
      });
      const permission = new Uint8Array(size.width * size.height).fill(255);
      const stickerPart = new Uint8Array(scene.part.length).map((_, i) => {
        const x = i % size.width, y = Math.floor(i / size.width);
        return x >= stickerBox.x && y >= stickerBox.y && x < stickerBox.x + stickerBox.width && y < stickerBox.y + stickerBox.height ? 255 : 0;
      });
      const graphicRgba = new Uint8Array(32 * 32 * 4).fill(180);
      const graphicPixels = encodeGeneralImagePixels(32, 32, graphicRgba)!;
      const graphicSha = await sha256Bytes(graphicRgba);
      let view = { ...initialGeneralImageTaskView(), assignmentId: 'assignment-1', taskId: TASK };
      const imageEditSpy = vi.fn((...args: Parameters<GeneralImageWorkerPort['imageEdit']>) => client.imageEdit(...args));
      const spend = createGeneralImageSpendLedger({ imageEdit: imageEditSpy } as unknown as GeneralImageWorkerPort, {
        view: () => view, set: partial => { view = { ...view, ...partial, assignmentId: 'assignment-1', taskId: TASK }; },
        disposed: () => false, hasSharedAllowance: () => false, now: Date.now, journal: () => undefined,
      });
      const allowance = 2_000_000;
      spend.startAssignment(allowance, false, declaredExtraPaidSlots({ graphicPrintRetry: true, nearMissRefine: true }));
      spend.planTurn(REGIONAL, allowance, REGIONAL);
      const headroom = () => spend.state.imageServiceBlocked === null && spend.state.taskImageCeilings + REGIONAL <= allowance;
      const toNorm = (r: PixelRect) => ({ left: Math.round(r.x / size.width * 10000), top: Math.round(r.y / size.height * 10000), right: Math.round((r.x + r.width) / size.width * 10000), bottom: Math.round((r.y + r.height) / size.height * 10000) });
      const atlas: PartAtlas = {
        workingSize: size, nativeSize: size,
        getMask: (ref, _g, roi) => { const m = 'part' in ref ? (ref.part === 'target' ? scene.part : ref.part === 'sticker' ? stickerPart : null) : null; return m && roi ? projectWriteScope(m, size, size, roi) : m; },
        getMarkCore: (ref, _g, roi) => { const m = 'part' in ref ? (ref.part === 'target' ? scene.part : ref.part === 'sticker' ? stickerPart : null) : null; return m && roi ? projectWriteScope(m, size, size, roi) : m; },
        isReliable: () => true, listParts: () => ['target', 'sticker'], listPicks: () => [], listEdgeProtectedParts: () => [],
      };
      const scene0: LayerProgramWireScene = {
        native: size, working: size, backdrop: 'plain', subject: { x: 4, y: 4, width: size.width - 8, height: size.height - 8 },
        tilt: null, corners: [], logoReference: false, upscale: false, inpaintDonorAvailable: true, inpaintLamaAvailable: true, generativeEditAvailable: true,
        parts: [
          { id: 'target', kind: 'mark', label: 'cable', reliable: true, box: toNorm(mark) },
          { id: 'sticker', kind: 'mark', label: 'sticker', reliable: true, box: toNorm(stickerBox) },
        ],
      };
      const removal: Extract<Layer, { kind: 'patch' }> = { id: 'remove-target', kind: 'patch', where: { part: 'target' }, detail: 'none', source: { inpaint: 'donor' } };
      const stickerLayer: Extract<Layer, { kind: 'patch' }> = { id: 'sticker', kind: 'patch', where: { part: 'sticker' }, detail: 'none', source: { generative: { prompt: STICKER_PROMPT, refs: [] } } };
      vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({ winner: 'local', rankCalls: 0, reason: 'paid-worse-residual' });
      let stickerRan = false;
      let removalSeen = 0;

      await runLayerProgramFlow({
        paidPatchCache: createPaidPatchCache(), programId: TASK, sourceSha256: 'c'.repeat(64), goal: 'Use the image model to generate a blue sticker, and remove the cable.',
        initialGenerativeAdmission: true,
        workingSource: scene.source, scene: scene0, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: true, steerEpoch: 0,
        signal, isSteerEpochCurrent: () => true,
        groundQuery: q => ({ kind: 'resolved', id: q.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
        competitionConfig: { enabledKinds: { removal: false } }, checkPaidPatchPeople: async () => true,
        hasImageServiceCapacity: () => headroom(),
        maySendAnotherPaidCall: () => mayDispatchPaidCallThisTurn({ ...spend.turnSlots(), firstHoldMicros: null }, REGIONAL) && headroom(),
        mayRefineNearMiss: () => nearMissSlotFits(spend.turnSlots(), REGIONAL) && headroom(),
        hasPaidComparisonCapacity: () => true,
        userPermissionMask: { size, alpha: permission },
        propose: async ctx => ctx.mode === 'plan'
          ? { kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal, stickerLayer],
            intent: [{ id: 'i1', layerId: 'remove-target', say: 'Remove cable.' }, { id: 'i2', layerId: 'sticker', say: 'Add sticker.' }], summary: 'Plan.' }
          : { kind: 'layer-program-cannot-meet', layerId: 'remove-target', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
        review: async () => removalSeen === 0
          ? { state: 'partial', doubts: [{ findingId: 'f1', layerId: 'remove-target', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, repairable: true, note: 'cable left' }] }
          : { state: 'clean', doubts: [] },
        runSource: async (op, crop, alpha, ring) => {
          if (!('generative' in op)) {
            const data = crop.data.slice();
            for (let i = 0; i < alpha.length; i++) if (alpha[i]) data.set([150, 150, 150, 255], i * 4);
            return { ...crop, data };
          }
          if (op.generative.prompt === STICKER_PROMPT) {
            if (!stickerRan && removalSeen === 1) {
              stickerRan = true;
              const secondReq: GeneralImageServiceRequest = retryKind === 'graphic'
                ? {
                    version, taskId: TASK, intentEpoch: 0, prompt: 'Place the approved graphic sticker.', cropOnly: true, patchKind: 'add-integrate', maxCostMicros: REGIONAL,
                    source: sourceAsset, mask: rectMask(size.width, size.height, stickerBox), softZone: rectSoftZone(size.width, size.height, stickerBox),
                    approvedReference: { asset: { id: 'ref-graphic', name: 'Graphic', role: 'reference', ...graphicPixels }, purpose: 'Apply graphic', disclosed: true, pixelSha256: graphicSha },
                    approvedReferenceDigests: [graphicSha], ...fields,
                  } as GeneralImageServiceRequest
                : {
                    version, taskId: TASK, intentEpoch: 0, prompt: STICKER_PROMPT, cropOnly: true, patchKind: 'remove', maxCostMicros: REGIONAL,
                    source: sourceAsset, mask: rectMask(size.width, size.height, stickerBox), ...fields,
                  } as GeneralImageServiceRequest;
              const runOnce = () => spend.dispatchImageEdit(secondReq, { signal, live: () => true, begin: () => undefined, end: () => undefined, onDelivered: r => r.pixels });
              await runOnce().catch(() => runOnce());
            }
            const data = crop.data.slice();
            for (let i = 0; i < alpha.length; i++) if (alpha[i]) data.set([30, 40, 180, 255], i * 4);
            return { ...crop, data };
          }
          removalSeen++;
          return generativeSourcePlugin.execute(op, crop, alpha, ring, {
            runGenerative: async req => {
              const mask = new Uint8Array(size.width * size.height * 4);
              for (let y = 0; y < req.rgbCrop.height; y++) for (let x = 0; x < req.rgbCrop.width; x++) {
                const v = req.alpha[y * req.rgbCrop.width + x]!;
                if (v) mask.fill(v, ((req.rgbCrop.roi.y + y) * size.width + req.rgbCrop.roi.x + x) * 4, ((req.rgbCrop.roi.y + y) * size.width + req.rgbCrop.roi.x + x) * 4 + 4);
              }
              const wire = parseGeneralImageServiceRequest(JSON.parse(JSON.stringify({
                version, taskId: TASK, intentEpoch: 0, prompt: req.prompt,
                source: sourceAsset,
                mask: { id: 'mask', role: 'mask', name: 'Mask', ...encodeGeneralImagePixels(size.width, size.height, mask)! },
                cropOnly: req.cropOnly, patchKind: req.patchKind, maskOrigin: 'person', maxCostMicros: REGIONAL, ...fields,
              })))!;
              const reply = await spend.dispatchImageEdit(wire, { signal, live: () => true, begin: () => undefined, end: () => undefined, onDelivered: r => r.pixels, ...(req.nearMiss ? { nearMiss: true } : {}) })
                .catch((e: unknown) => { throw e instanceof GeneralImageImageServiceError ? new SourceUnavailableError('source:generative', e.message) : e; });
              const pixels = decodeGeneralImagePixels(reply)!;
              const data = new Uint8Array(req.rgbCrop.width * req.rgbCrop.height * 4);
              for (let y = 0; y < req.rgbCrop.height; y++) {
                const from = ((req.rgbCrop.roi.y + y) * size.width + req.rgbCrop.roi.x) * 4;
                data.set(pixels.subarray(from, from + req.rgbCrop.width * 4), y * req.rgbCrop.width * 4);
              }
              return { ...req.rgbCrop, data };
            },
          });
        },
      });
      const removalBody = pictures[0]!;
      expect(pictures.filter(p => p === removalBody)).toHaveLength(1);
      expect(imageEditSpy.mock.calls.map(c => c[4])).toEqual([
        { run: '0-1' }, { run: '0-1' }, { run: '0-1' }, { refuseRepeat: true, run: '0-1' },
      ]);
      // Total settled covers only the 1 removal post + the second layer (never a double-charged removal).
      expect(spend.state.assignmentSettled).toBe(80_000);
      spend.dispose();
    }, 60_000,
  );

  it('two edits in one run: retrying the second edit after an empty reply never clears the first, so the first edit’s automatic second draft is still refused', async () => {
    const size = { width: 1024, height: 480 };
    const scene = syntheticScene(size, { x: 492, y: 228, width: 40, height: 24 });
    const source = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(size.width, size.height, scene.source.data)! };
    const clean = encodeGeneralImagePixels(size.width, size.height, scene.paidClean.data)!;
    const { client, pictures, fields } = await engine('gemini', source, clean, true, {
      onPost: index => index === 1 ? 'empty-reply' : 'ok',
    });
    const req1: GeneralImageServiceRequest = {
      version, taskId: TASK, intentEpoch: 0, prompt: 'Remove the white cable.', cropOnly: true, patchKind: 'remove', maxCostMicros: REGIONAL,
      source, mask: rectMask(size.width, size.height, { x: 492, y: 228, width: 40, height: 24 }), ...fields,
    } as GeneralImageServiceRequest;
    const req2: GeneralImageServiceRequest = {
      version, taskId: TASK, intentEpoch: 0, prompt: 'Remove the blue sticker.', cropOnly: true, patchKind: 'remove', maxCostMicros: REGIONAL,
      source, mask: rectMask(size.width, size.height, { x: 100, y: 100, width: 40, height: 24 }), ...fields,
    } as GeneralImageServiceRequest;

    await client.imageEdit(req1, signal, undefined, undefined, { run: '0-1' });
    await expect(client.imageEdit(req2, signal, undefined, undefined, { run: '0-1' }))
      .rejects.toMatchObject({ dispatch: 'sent', diagnostic: { reason: 'response-envelope' } });
    // Automatic retry of req2 in the same run after the verified empty reply.
    await client.imageEdit(req2, signal, undefined, undefined, { run: '0-1' });
    // Edit 1's wider automatic second draft posts the same NB3 body on a small photo and must still be refused.
    const req1Wider: GeneralImageServiceRequest = {
      ...req1, mask: rectMask(size.width, size.height, { x: 476, y: 212, width: 72, height: 56 }),
    };
    await expect(client.imageEdit(req1Wider, signal, undefined, undefined, { refuseRepeat: true, run: '0-1' }))
      .rejects.toMatchObject({ dispatch: 'notSent', reason: 'repeated-request' });
    expect(pictures.filter(p => p === pictures[0])).toHaveLength(1);
    expect(pictures).toHaveLength(3);
  }, 60_000);

  it('Try Again in the middle starts a new run without clearing the old run, and an older client without a run id stays strict', async () => {
    const size = { width: 1024, height: 480 };
    const scene = syntheticScene(size, { x: 492, y: 228, width: 40, height: 24 });
    const source = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(size.width, size.height, scene.source.data)! };
    const clean = encodeGeneralImagePixels(size.width, size.height, scene.paidClean.data)!;
    const { client, pictures, fields } = await engine('gemini', source, clean, true);

    const req1: GeneralImageServiceRequest = {
      version, taskId: TASK, intentEpoch: 0, prompt: 'Remove the white cable.', cropOnly: true, patchKind: 'remove', maxCostMicros: REGIONAL,
      source, mask: rectMask(size.width, size.height, { x: 492, y: 228, width: 40, height: 24 }), ...fields,
    } as GeneralImageServiceRequest;
    const req2: GeneralImageServiceRequest = {
      version, taskId: TASK, intentEpoch: 0, prompt: 'Remove the blue sticker.', cropOnly: true, patchKind: 'remove', maxCostMicros: REGIONAL,
      source, mask: rectMask(size.width, size.height, { x: 100, y: 100, width: 40, height: 24 }), ...fields,
    } as GeneralImageServiceRequest;

    // Older client (omits run id): repeating req2 never clears req1, so req1's automatic second try is still refused.
    await client.imageEdit(req1, signal);
    await client.imageEdit(req2, signal);
    await client.imageEdit(req2, signal);
    await expect(client.imageEdit(req1, signal, undefined, undefined, { refuseRepeat: true }))
      .rejects.toMatchObject({ dispatch: 'notSent', reason: 'repeated-request' });
    expect(pictures.filter(p => p === pictures[0])).toHaveLength(1);

    // Named run 'r1' posts req1 and req2; Try Again in the middle ('r2') sends req1 and allows req2 as its own distinct second try,
    // refuses req1 as a repeat in 'r2', and never clears 'r1' (so req1 in 'r1' is still refused).
    await client.imageEdit(req1, signal, undefined, undefined, { run: 'r1' });
    await client.imageEdit(req2, signal, undefined, undefined, { run: 'r1' });
    await client.imageEdit(req1, signal, undefined, undefined, { run: 'r2' });
    await client.imageEdit(req2, signal, undefined, undefined, { refuseRepeat: true, run: 'r2' });
    await expect(client.imageEdit(req1, signal, undefined, undefined, { refuseRepeat: true, run: 'r2' }))
      .rejects.toMatchObject({ dispatch: 'notSent', reason: 'repeated-request' });
    await expect(client.imageEdit(req1, signal, undefined, undefined, { refuseRepeat: true, run: 'r1' }))
      .rejects.toMatchObject({ dispatch: 'notSent', reason: 'repeated-request' });
  }, 60_000);

  it('a new turn (advanceIntent) clears prior-turn memory so the new turn’s distinct automatic second draft is sent', async () => {
    const size = { width: 1024, height: 1024 };
    const scene = syntheticScene(size, { x: 492, y: 492, width: 40, height: 24 });
    const source = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(size.width, size.height, scene.source.data)! };
    const clean = encodeGeneralImagePixels(size.width, size.height, scene.paidClean.data)!;
    const { client, pictures, fields } = await engine('openai', source, clean, true);

    const reqA: GeneralImageServiceRequest = {
      version, taskId: TASK, intentEpoch: 0, prompt: 'Remove the white cable.', cropOnly: true, patchKind: 'remove', maxCostMicros: REGIONAL,
      source, mask: rectMask(size.width, size.height, { x: 492, y: 492, width: 40, height: 24 }), ...fields,
    } as GeneralImageServiceRequest;
    const reqB: GeneralImageServiceRequest = {
      version, taskId: TASK, intentEpoch: 0, prompt: 'Remove the white cable.', cropOnly: true, patchKind: 'remove', maxCostMicros: REGIONAL,
      source, mask: rectMask(size.width, size.height, { x: 476, y: 476, width: 72, height: 56 }), ...fields,
    } as GeneralImageServiceRequest;
    const reqC: GeneralImageServiceRequest = {
      version, taskId: TASK, intentEpoch: 1, prompt: 'Remove the white cable.', cropOnly: true, patchKind: 'remove', maxCostMicros: REGIONAL,
      source, mask: rectMask(size.width, size.height, { x: 484, y: 484, width: 56, height: 40 }), ...fields,
    } as GeneralImageServiceRequest;

    // Turn 0 posts reqA and distinct automatic second try reqB (no run id -> older client too).
    await client.imageEdit(reqA, signal);
    await client.imageEdit(reqB, signal, undefined, undefined, { refuseRepeat: true });
    // Turn 1 (intentEpoch: 1 -> advanceIntent) posts reqC, then its distinct automatic second try reqB is admitted.
    await client.imageEdit(reqC, signal);
    await client.imageEdit({ ...reqB, intentEpoch: 1 }, signal, undefined, undefined, { refuseRepeat: true });
    expect(pictures).toHaveLength(4);
    // Inside turn 1, repeating reqB again as a second try is now refused.
    await expect(client.imageEdit({ ...reqB, intentEpoch: 1 }, signal, undefined, undefined, { refuseRepeat: true }))
      .rejects.toMatchObject({ dispatch: 'notSent', reason: 'repeated-request' });
  }, 60_000);

  it('engine restart between two calls: nothing is remembered in memory, the old task is unavailable, and the disk spending limit still holds', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'eng-secondtry-restart-'));
    tempDirs.push(dir);
    const ledgerPath = join(dir, 'spend-ledger.json');
    const size = { width: 1024, height: 480 };
    const scene = syntheticScene(size, { x: 492, y: 228, width: 40, height: 24 });
    const source = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(size.width, size.height, scene.source.data)! };
    const clean = encodeGeneralImagePixels(size.width, size.height, scene.paidClean.data)!;
    const port = await freePort();
    // $0.25 allowance: Call 1 settles $0.04 (remaining $0.21 >= $0.20 hold); after restart Call 2 settles $0.04 (remaining $0.17 < $0.20 -> Call 3 refused).
    const eng1 = await engine('gemini', source, clean, true, { ledgerPath, port, allowanceMicros: 250_000 });
    const req1: GeneralImageServiceRequest = {
      version, taskId: TASK, intentEpoch: 0, prompt: 'Remove the white cable.', cropOnly: true, patchKind: 'remove', maxCostMicros: REGIONAL,
      source, mask: rectMask(size.width, size.height, { x: 492, y: 228, width: 40, height: 24 }), ...eng1.fields,
    } as GeneralImageServiceRequest;
    await eng1.client.imageEdit(req1, signal, undefined, undefined, { run: '0-1' });
    expect(eng1.pictures).toHaveLength(1);

    // Restart engine on the same port and disk ledger.
    await services.pop()!.close();
    const eng2 = await engine('gemini', source, clean, true, { ledgerPath, port, allowanceMicros: 250_000, skipOpenTask: true });
    // Old task has no grant after restart -> 409 task-unavailable, 0 posts, disk ledger settled intact.
    await expect(eng2.client.imageEdit(req1, signal, undefined, undefined, { refuseRepeat: true, run: '0-1' })).rejects.toThrow();
    expect(eng2.pictures).toHaveLength(0);
    expect((await eng2.client.spendLedger!('assignment-1', signal)).assignment).toMatchObject({ heldMicros: 0, settledMicros: 40_000, remainingMicros: 210_000 });

    // Re-opening a task under the same assignment: posted hashes were only in memory so the same body is sent once,
    // and then the on-disk spending limit ($0.17 left < $0.20 hold) refuses any further call.
    await eng2.openTask('task-after-restart', 'assignment-1', 250_000);
    await eng2.client.imageEdit({ ...req1, taskId: 'task-after-restart' }, signal, undefined, undefined, { refuseRepeat: true, run: '0-1' });
    expect(eng2.pictures).toHaveLength(1);
    expect((await eng2.client.spendLedger!('assignment-1', signal)).assignment).toMatchObject({ heldMicros: 0, settledMicros: 80_000, remainingMicros: 170_000 });
    await expect(eng2.client.imageEdit({ ...req1, taskId: 'task-after-restart' }, signal, undefined, undefined, { run: '0-2' })).rejects.toThrow();
    expect(eng2.pictures).toHaveLength(1);
  }, 60_000);
});
