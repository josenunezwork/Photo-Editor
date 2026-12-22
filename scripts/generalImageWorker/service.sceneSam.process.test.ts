import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { bytesToBase64, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  SAM31_CHECKPOINT_SHA256,
  SAM31_MODEL_ID,
  SAM31_VERSION,
  type Sam31Request,
  type Sam31Response,
  type Sam31Status,
} from '@/lib/segmentation/sam31Protocol';
import { type GeneralImageAsset, type GeneralImageCanvasPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend } from './service';

const TEST_ORIGIN = 'http://127.0.0.1:6310';
const TEST_TOKEN = 'd'.repeat(64);

function makeScenePhoto(width: number, height: number): GeneralImageAsset {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      // Non-plain checkered room scene so Tier-0 has NO `product` part (backdrop: 'uncertain').
      const checker = ((Math.floor(x / 16) + Math.floor(y / 16)) % 2) ? 170 : 115;
      const inCabinet = x >= 24 && x < 76 && y >= 20 && y < 104;
      const inPerson = x >= 88 && x < 118 && y >= 28 && y < 116;
      if (inCabinet) {
        data[o] = 180; data[o + 1] = 148; data[o + 2] = 104; data[o + 3] = 255;
      } else if (inPerson) {
        data[o] = 90; data[o + 1] = 110; data[o + 2] = 145; data[o + 3] = 255;
      } else {
        data[o] = checker; data[o + 1] = checker - 10; data[o + 2] = checker - 20; data[o + 3] = 255;
      }
    }
  }
  const encoded = encodeGeneralImagePixels(width, height, data)!;
  return { id: 'source', name: 'Room scene', role: 'source', ...encoded };
}

function makeRectAlpha(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) alpha[y * width + x] = 255;
  return alpha;
}

async function freePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      server.close(err => (err || !addr || typeof addr === 'string' ? reject(err ?? new Error('No port')) : resolve(addr.port)));
    });
  });
}

let activeService: ReturnType<typeof createGeneralImageWorkerService> | undefined;
const originalFetch = globalThis.fetch;

afterEach(async () => {
  globalThis.fetch = originalFetch;
  vi.unstubAllGlobals();
  await activeService?.close();
  activeService = undefined;
});

describe('Tier-1 SAM grounding through controller -> /v1/sam/scene-query -> sceneModelWorkerAdapter', () => {

  it.each(['none', 'overlap', 'unavailable', 'stopped'] as const)('grounds a generative matte over HTTP and fences protected or stopped pixels (%s)', async people => {
    const photo = makeScenePhoto(128, 128);
    const cabinetAlpha = makeRectAlpha(128, 128, 24, 20, 76, 104);
    const personAlpha = makeRectAlpha(128, 128, 28, 24, 43, 44);
    const readyStatus: Sam31Status = {
      version: SAM31_VERSION,
      state: 'ready',
      modelId: SAM31_MODEL_ID,
      checkpointSha256: SAM31_CHECKPOINT_SHA256,
      backend: 'mps',
      capabilities: ['interactive', 'text'],
    };
    const sam31NoPeople = {
      snapshot: () => readyStatus,
      status: async () => readyStatus,
      segment: async (req: Sam31Request): Promise<Sam31Response> => {
        if (req.mode === 'text' && req.text.toLowerCase().includes('cabinet')) {
          return {
            version: SAM31_VERSION,
            requestId: req.requestId,
            sourceSha256: req.source.sha256,
            width: req.source.width,
            height: req.source.height,
            modelId: SAM31_MODEL_ID,
            checkpointSha256: SAM31_CHECKPOINT_SHA256,
            backend: 'mps',
            mode: 'text',
            masks: [{ alpha8Base64: bytesToBase64(cabinetAlpha), score: 0.95, scoreKind: 'detector-confidence' }],
            detectedCount: 1,
            hasMore: false,
            elapsedMs: { encode: 1, decode: 1 },
          };
        }
        const personRequest = req.mode === 'text' && /person|people/i.test(req.text);
        if (personRequest && people === 'unavailable') throw new Error('Offline segmenter unavailable');
        const foundPerson = personRequest && people === 'overlap';
        return {
          version: SAM31_VERSION,
          requestId: req.requestId,
          sourceSha256: req.source.sha256,
          width: req.source.width,
          height: req.source.height,
          modelId: SAM31_MODEL_ID,
          checkpointSha256: SAM31_CHECKPOINT_SHA256,
          backend: 'mps',
          mode: req.mode,
          masks: foundPerson ? [{ alpha8Base64: bytesToBase64(personAlpha), score: 0.97, scoreKind: 'detector-confidence' }] : [],
          detectedCount: foundPerson ? 1 : 0,
          hasMore: false,
          elapsedMs: { encode: 1, decode: 1 },
        };
      },
      close: async () => {},
    };

    const port = await freePort();
    const imageService = {
      provider: 'openai' as const,
      model: 'gpt-image-2.6-sunburst',
      maxCostMicrosPerCall: 500_000,
      executionRevision: 'rev-1',
    };
    const statusWithImage = { ...candidateFixtureStatus, imageService };
    let markEntered!: () => void;
    let releaseProvider!: () => void;
    const entered = new Promise<void>(resolve => { markEntered = resolve; });
    const providerGate = new Promise<void>(resolve => { releaseProvider = resolve; });
    const imageEdit = vi.fn<GeneralImageWorkerBackend['imageEdit']>(async req => {
      markEntered();
      if (people === 'stopped') await providerGate;
      const out = decodeGeneralImagePixels(req.source)!;
      // A provider may paint beyond the supplied matte. The worker and runner clamp its reply.
      const mask = decodeGeneralImagePixels(req.mask!)!;
      for (let i = 0; i < 128 * 128; i += 1) {
        if (mask[i * 4 + 3] || people === 'overlap' && personAlpha[i]) {
          out[i * 4] = 85; out[i * 4 + 1] = 105; out[i * 4 + 2] = 135;
        }
      }
      return {
        pixels: encodeGeneralImagePixels(128, 128, out)!,
        summary: 'Slate cabinet.',
        measurements: {},
        chargedMicros: 55_000,
        reservedMicros: req.maxCostMicros,
        costStatus: 'actual' as const,
        usage: { textInputTokens: 10, imageInputTokens: 10, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 10 },
      };
    });
    const propose: GeneralImageWorkerBackend['propose'] = async req => {
      if (req.layerProgram?.mode === 'review') {
        return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
      }
      return generalImageTestTurn(req, {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-slate', say: 'Recolour the cabinet slate blue.', layerId: 'l-gen' }],
        queries: [
          { id: 'cabinet', query: { kind: 'find', noun: 'cabinet', count: 'one' } },
          { id: 'people', query: { kind: 'auto-people' } },
        ],
        pre: [{
          id: 'l-gen',
          kind: 'patch',
          where: { union: [{ part: 'cabinet' }, { intersect: [{ part: 'cabinet' }, { part: 'people' }] }] },
          protect: { part: 'people' },
          source: { generative: { prompt: 'Repaint the cabinet slate blue.', refs: [] } },
          detail: 'none',
        }],
        reframe: null,
        post: [],
        summary: 'Repaint cabinet slate blue.',
      });
    };

    activeService = createGeneralImageWorkerService({
      origin: TEST_ORIGIN,
      port,
      token: TEST_TOKEN,
      backend: { status: async () => statusWithImage, propose, imageEdit },
      runner: { available: async () => true, experiment: vi.fn(), cancel: async () => {} },
      sam31: sam31NoPeople,
    });
    await activeService.listen();
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const rewritten = rawUrl.replace('http://127.0.0.1:48732', `http://127.0.0.1:${port}`);
      const headers = new Headers(init?.headers);
      if (!headers.has('Origin')) headers.set('Origin', TEST_ORIGIN);
      return originalFetch(rewritten, { ...init, headers });
    }) as typeof fetch;

    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${TEST_TOKEN}`);
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas);
    const running = controller.start({
      goal: 'Use the image model to repaint the cabinet slate blue.',
      assets: [photo],
      binding: { documentId: 'doc-gen-409', revision: 1, generation: 1 },
      sourceKey: 'k-gen',
      sharePreviews: true,
      maxImageCostMicros: 500_000,
      maxModelCostMicros: 400_000,
    });

    if (people === 'stopped') {
      try {
        await Promise.race([entered, running.then(() => { throw new Error('Stopped test did not reach image dispatch.'); })]);
        const assignmentId = controller.getSnapshot().assignmentId!;
        const ledger = () => activeService!.spendLedgerSnapshot!(assignmentId);
        expect(ledger()).toMatchObject({ heldMicros: 500_000 });
        controller.stop();
        expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [], partialPreview: null });
        expect(ledger()).toMatchObject({ heldMicros: 500_000 });
        releaseProvider();
        await running;
        await vi.waitFor(() => {
          const imageCalls = ledger()?.calls.filter(call => call.reservedMicros === imageService.maxCostMicrosPerCall);
          expect(imageCalls).toHaveLength(1);
          expect(imageCalls?.[0]).toMatchObject({ status: 'settled' });
          expect(ledger()).toMatchObject({ heldMicros: 0 });
        });
        expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [], partialPreview: null });
        expect(canvas.publish).not.toHaveBeenCalled();
      } finally {
        releaseProvider();
        await running;
        controller.dispose();
      }
      return;
    }
    await running;

    const snap = controller.getSnapshot();
    if (people === 'unavailable') {
      expect(imageEdit).not.toHaveBeenCalled();
      expect(snap.imageCostMicros).toBe(0);
      const ledger = snap.assignmentId ? activeService.spendLedgerSnapshot?.(snap.assignmentId) : null;
      expect(ledger?.heldMicros ?? 0).toBe(0);
      expect(ledger?.calls.filter(call => call.reservedMicros === imageService.maxCostMicrosPerCall) ?? []).toEqual([]);
      controller.dispose();
      return;
    }
    expect(snap.phase, snap.error ?? snap.summary).toBe('ready');
    expect(imageEdit).toHaveBeenCalledOnce();
    expect(imageEdit.mock.calls[0]?.[0].mask).not.toBeNull();
    const out = decodeGeneralImagePixels(snap.candidates[0]!.pixels)!;
    const orig = decodeGeneralImagePixels(photo)!;
    // Inside cabinet changed to slate blue (85, 105, 135).
    const cabOff = (60 * 128 + 48) * 4;
    expect(Array.from(out.slice(cabOff, cabOff + 3))).toEqual([85, 105, 135]);
    const sentAlpha = decodeGeneralImagePixels(imageEdit.mock.calls[0]![0].mask!)!;
    let protectedDelta = 0;
    for (let i = 0; i < cabinetAlpha.length; i += 1) {
      if (cabinetAlpha[i] && (people !== 'overlap' || !personAlpha[i])) continue;
      expect(sentAlpha[i * 4 + 3]).toBe(0);
      for (let channel = 0; channel < 4; channel += 1) {
        const offset = i * 4 + channel;
        protectedDelta = Math.max(protectedDelta, Math.abs(out[offset]! - orig[offset]!));
      }
    }
    expect(protectedDelta).toBe(0);
    controller.dispose();
  });
});
