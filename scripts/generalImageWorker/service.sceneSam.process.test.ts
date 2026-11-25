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
import type { GeneralImageAsset, GeneralImageCanvasPort } from '@/lib/automation/generalImage/types';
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

function createSam31Harness(width: number, height: number) {
  const seenRequests: Sam31Request[] = [];
  const cabinetAlpha = makeRectAlpha(width, height, 24, 20, 76, 104);
  const personAlpha = makeRectAlpha(width, height, 88, 28, 118, 116);
  // Build a 2x2 regular glass pane lattice (4 panes >= SAM_BANK_MIN_INSTANCES=3).
  const paneBoxes = [
    { x: 28, y: 26, width: 18, height: 24 },
    { x: 52, y: 26, width: 18, height: 24 },
    { x: 28, y: 56, width: 18, height: 24 },
    { x: 52, y: 56, width: 18, height: 24 },
  ];
  const paneUnion = new Uint8Array(width * height);
  for (const b of paneBoxes) {
    for (let y = b.y; y < b.y + b.height; y += 1) {
      for (let x = b.x; x < b.x + b.width; x += 1) paneUnion[y * width + x] = 255;
    }
  }
  const readyStatus: Sam31Status = {
    version: SAM31_VERSION,
    state: 'ready',
    modelId: SAM31_MODEL_ID,
    checkpointSha256: SAM31_CHECKPOINT_SHA256,
    backend: 'mps',
    capabilities: ['interactive', 'text'],
  };
  return {
    seenRequests,
    sam31: {
      snapshot: () => readyStatus,
      status: async () => readyStatus,
      segment: async (req: Sam31Request): Promise<Sam31Response> => {
        seenRequests.push(req);
        if (req.mode === 'text') {
          const text = req.text.toLowerCase();
          if (text.includes('glass') || text.includes('pane')) {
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
              masks: paneBoxes.map((b, i) => ({
                alpha8Base64: bytesToBase64(makeRectAlpha(width, height, b.x, b.y, b.x + b.width, b.y + b.height)),
                score: 0.93 - i * 0.01,
                scoreKind: 'detector-confidence' as const,
              })),
              detectedCount: paneBoxes.length,
              hasMore: false,
              acceptedUnion: {
                alpha8Base64: bytesToBase64(paneUnion),
                instances: paneBoxes.length,
                minScore: 0.9,
                areaFraction: 0.12,
              },
              acceptedBoxes: paneBoxes.map((b, i) => ({
                score: 0.93 - i * 0.01,
                bbox: { x: b.x, y: b.y, width: b.width, height: b.height },
                area: b.width * b.height,
              })),
              elapsedMs: { encode: 1, decode: 1 },
            };
          }
          if (text.includes('person') || text.includes('people')) {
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
              masks: [{ alpha8Base64: bytesToBase64(personAlpha), score: 0.94, scoreKind: 'detector-confidence' }],
              detectedCount: 1,
              hasMore: false,
              elapsedMs: { encode: 1, decode: 1 },
            };
          }
          if (text.includes('cabinet') || text.includes('locker')) {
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
        }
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
          masks: req.mode === 'interactive'
            ? [{ alpha8Base64: bytesToBase64(cabinetAlpha), score: 0.92, scoreKind: 'predicted-iou' }]
            : [],
          detectedCount: req.mode === 'interactive' ? 1 : 0,
          hasMore: false,
          elapsedMs: { encode: 1, decode: 1 },
        };
      },
      close: async () => {},
    },
  };
}

describe('Tier-1 SAM grounding through controller -> /v1/sam/scene-query -> sceneModelWorkerAdapter', () => {
  it('resolves find, auto-people, and glass-pane queries on a non-plain scene with 0 outside-matte delta', async () => {
    const photo = makeScenePhoto(128, 128);
    const { sam31, seenRequests } = createSam31Harness(128, 128);
    const port = await freePort();
    const propose: GeneralImageWorkerBackend['propose'] = async req => {
      if (req.layerProgram?.mode === 'review') {
        return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
      }
      expect(req.layerProgram?.scene.semanticSegmentation).toBe(true);
      expect(req.layerProgram?.scene.localSkillSegmentation).toBe(true);
      return generalImageTestTurn(req, {
        kind: 'layer-program-plan',
        intent: [
          { id: 'i-cab', say: 'Brighten the cabinet while protecting people.', layerId: 'l-cab' },
          { id: 'i-panes', say: 'Slightly cool the glass panes.', layerId: 'l-panes' },
        ],
        queries: [
          { id: 'cabinet', query: { kind: 'find', noun: 'cabinet', count: 'one' } },
          { id: 'people', query: { kind: 'auto-people' } },
          { id: 'panes', query: { kind: 'find', noun: 'glass panes', count: 'all' } },
        ],
        pre: [
          {
            id: 'l-cab',
            kind: 'adjust',
            where: { part: 'cabinet' },
            protect: { part: 'people' },
            node: { type: 'exposure', params: { exposure: 0.8 }, opacity: 1 },
          },
          {
            id: 'l-panes',
            kind: 'adjust',
            where: { part: 'panes' },
            protect: { part: 'people' },
            node: { type: 'color-temperature', params: { temperature: -0.35, tint: 0 }, opacity: 1 },
          },
        ],
        reframe: null,
        post: [],
        summary: 'Brighten the cabinet and cool glass panes while protecting people.',
      });
    };

    activeService = createGeneralImageWorkerService({
      origin: TEST_ORIGIN,
      port,
      token: TEST_TOKEN,
      backend: { status: async () => candidateFixtureStatus, propose, imageEdit: vi.fn() },
      runner: { available: async () => true, experiment: vi.fn(), cancel: async () => {} },
      sam31,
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
    // No layerProgramHooks! Exercises real buildTier0SceneModel + real /v1/sam/scene-query + sceneModelWorkerAdapter!
    const controller = createGeneralImageTaskController(worker, canvas);
    await controller.start({
      goal: 'Brighten the cabinet and cool its glass panes without touching people.',
      assets: [photo],
      binding: { documentId: 'doc-sam', revision: 1, generation: 1 },
      sourceKey: 'k-sam',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });

    const snap = controller.getSnapshot();
    expect(snap.phase).toBe('ready');
    // Verify SAM 3.1 received cabinet text, person text, and glass window pane lattice queries via sceneModelWorkerAdapter!
    const textPrompts = seenRequests.filter(r => r.mode === 'text').map(r => r.text);
    expect(textPrompts).toContain('cabinet');
    expect(textPrompts).toContain('person');
    expect(textPrompts).toContain('glass window pane');

    const orig = decodeGeneralImagePixels(photo)!;
    const out = decodeGeneralImagePixels(snap.candidates[0]!.pixels)!;
    // Cabinet interior (x=48, y=90, outside panes) was brightened!
    const cabOff = (90 * 128 + 48) * 4;
    expect(out[cabOff]!).toBeGreaterThan(orig[cabOff]! + 20);
    // Person (x=100, y=60) and background corner (x=4, y=4) stayed byte-identical!
    const personOff = (60 * 128 + 100) * 4;
    expect(Array.from(out.slice(personOff, personOff + 4))).toEqual(Array.from(orig.slice(personOff, personOff + 4)));
    expect(Array.from(out.slice(4 * 128 * 4 + 16, 4 * 128 * 4 + 20))).toEqual(Array.from(orig.slice(4 * 128 * 4 + 16, 4 * 128 * 4 + 20)));
    controller.dispose();
  });

  it('dispatches engine-derived masked { generative } Source without 409 task-unavailable while keeping fail-closed person check and 0-people auto-people resolution', async () => {
    const photo = makeScenePhoto(128, 128);
    const cabinetAlpha = makeRectAlpha(128, 128, 24, 20, 76, 104);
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
        // Person check returns 0 people (confirmed empty).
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
          masks: [],
          detectedCount: 0,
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
    const imageEdit = vi.fn<GeneralImageWorkerBackend['imageEdit']>(async req => {
      const out = decodeGeneralImagePixels(req.source)!;
      // Paint cabinet slate blue inside the received mask.
      const m = req.mask ? decodeGeneralImagePixels(req.mask)! : null;
      for (let i = 0; i < 128 * 128; i += 1) {
        if (m && m[i * 4 + 3]! > 0) {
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
          where: { part: 'cabinet' },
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
    await controller.start({
      goal: 'Repaint the cabinet slate blue.',
      assets: [photo],
      binding: { documentId: 'doc-gen-409', revision: 1, generation: 1 },
      sourceKey: 'k-gen',
      sharePreviews: true,
      maxImageCostMicros: 500_000,
      maxModelCostMicros: 400_000,
    });

    const snap = controller.getSnapshot();
    expect(snap.phase).toBe('ready');
    expect(imageEdit).toHaveBeenCalledOnce();
    expect(imageEdit.mock.calls[0]?.[0].mask).not.toBeNull();
    const out = decodeGeneralImagePixels(snap.candidates[0]!.pixels)!;
    const orig = decodeGeneralImagePixels(photo)!;
    // Inside cabinet changed to slate blue (85, 105, 135).
    const cabOff = (60 * 128 + 48) * 4;
    expect(Array.from(out.slice(cabOff, cabOff + 3))).toEqual([85, 105, 135]);
    // Outside cabinet stayed byte-exact.
    expect(Array.from(out.slice(0, 4))).toEqual(Array.from(orig.slice(0, 4)));
    controller.dispose();
  });
});
