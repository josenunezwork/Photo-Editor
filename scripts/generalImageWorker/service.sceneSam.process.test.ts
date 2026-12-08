import { createHash } from 'node:crypto';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID } from '@/lib/automation/generalImage/layerProgramOverlay';
import { bytesToBase64, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createProgramMemoryStore } from '@/lib/automation/generalImage/roleProgramMemory';
import {
  SAM31_CHECKPOINT_SHA256,
  SAM31_MODEL_ID,
  SAM31_VERSION,
  type Sam31Request,
  type Sam31Response,
  type Sam31Status,
} from '@/lib/segmentation/sam31Protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort } from '@/lib/automation/generalImage/types';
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
  it('preserves guarded speck mask flags through the HTTP protocol', async () => {
    const width = 300;
    const height = 300;
    const rgba = new Uint8Array(width * height * 4);
    const source = encodeGeneralImagePixels(width, height, rgba)!;
    const sourceSha256 = createHash('sha256').update(rgba).digest('hex');
    const { sam31 } = createSam31Harness(width, height);
    const segment = async (req: Sam31Request): Promise<Sam31Response> => {
      const alpha = new Uint8Array(width * height);
      for (let i = 0; i < 120; i++) {
        const x = 5 + (i % 12) * 20;
        const y = 5 + Math.floor(i / 12) * 20;
        alpha.fill(255, y * width + x, y * width + x + 2);
        alpha.fill(255, (y + 1) * width + x, (y + 1) * width + x + 2);
      }
      return {
        version: SAM31_VERSION, requestId: req.requestId, sourceSha256: req.source.sha256,
        width: req.source.width, height: req.source.height, modelId: SAM31_MODEL_ID,
        checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: 'text',
        masks: [{ alpha8Base64: bytesToBase64(alpha), score: 0.85, scoreKind: 'detector-confidence' }],
        detectedCount: 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 },
      };
    };
    const port = await freePort();
    activeService = createGeneralImageWorkerService({
      origin: TEST_ORIGIN, port, token: TEST_TOKEN,
      backend: { status: async () => candidateFixtureStatus, propose: vi.fn(), imageEdit: vi.fn() },
      runner: { available: async () => true, experiment: vi.fn(), cancel: async () => {} },
      sam31: { ...sam31, segment },
    });
    await activeService.listen();
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      headers.set('Origin', TEST_ORIGIN);
      return originalFetch(rawUrl.replace('http://127.0.0.1:48732', `http://127.0.0.1:${port}`), { ...init, headers });
    }) as typeof fetch;
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${TEST_TOKEN}`);
    for (const text of ['cabinet', 'watermark']) {
      const result = await worker.sceneSamQuery!({ version: GENERAL_IMAGE_PROTOCOL, kind: 'segment-text', source, sourceSha256, text }, new AbortController().signal);
      expect(result.kind).toBe('masks');
      if (result.kind !== 'masks') throw new Error('expected masks');
      expect(result.masks[0]).toMatchObject({ unreliable: true, cleanupGuarded: true });
    }
  });

  it('runs SAM once per (photo, name) when the same names are asked again over HTTP', async () => {
    const width = 300;
    const height = 300;
    const rgba = new Uint8Array(width * height * 4);
    const source = encodeGeneralImagePixels(width, height, rgba)!;
    const sourceSha256 = createHash('sha256').update(rgba).digest('hex');
    const { sam31 } = createSam31Harness(width, height);
    let samCalls = 0;
    const segment = async (req: Sam31Request): Promise<Sam31Response> => {
      samCalls += 1;
      const alpha = new Uint8Array(width * height);
      alpha.fill(255, 100 * width + 50, 100 * width + 250);
      return {
        version: SAM31_VERSION, requestId: req.requestId, sourceSha256: req.source.sha256,
        width: req.source.width, height: req.source.height, modelId: SAM31_MODEL_ID,
        checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: 'text',
        masks: [{ alpha8Base64: bytesToBase64(alpha), score: 0.9, scoreKind: 'detector-confidence' }],
        detectedCount: 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 },
      };
    };
    const port = await freePort();
    activeService = createGeneralImageWorkerService({
      origin: TEST_ORIGIN, port, token: TEST_TOKEN,
      backend: { status: async () => candidateFixtureStatus, propose: vi.fn(), imageEdit: vi.fn() },
      runner: { available: async () => true, experiment: vi.fn(), cancel: async () => {} },
      sam31: { ...sam31, segment },
    });
    await activeService.listen();
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      headers.set('Origin', TEST_ORIGIN);
      return originalFetch(rawUrl.replace('http://127.0.0.1:48732', `http://127.0.0.1:${port}`), { ...init, headers });
    }) as typeof fetch;
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${TEST_TOKEN}`);
    for (let pass = 0; pass < 3; pass++) {
      for (const text of ['wooden table', 'mug', 'spoon']) {
        const result = await worker.sceneSamQuery!({ version: GENERAL_IMAGE_PROTOCOL, kind: 'segment-text', source, sourceSha256, text }, new AbortController().signal);
        expect(result.kind === 'masks' && result.masks.length).toBe(1);
      }
    }
    expect(samCalls).toBe(3);
  });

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

  it('uses worker Plan and Keep to admit memory, then runs exact Open and near-match Plan diff on new photos', async () => {
    function makeStudioProductAsset(id: string, productRgb: readonly [number, number, number], badgeRgb: readonly [number, number, number]): GeneralImageAsset {
      const w = 128;
      const h = 128;
      const data = new Uint8Array(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        data[i * 4] = 248; data[i * 4 + 1] = 248; data[i * 4 + 2] = 248; data[i * 4 + 3] = 255;
      }
      for (let y = 26; y < 98; y++) {
        for (let x = 32; x < 92; x++) {
          const o = (y * w + x) * 4;
          data[o] = productRgb[0]; data[o + 1] = productRgb[1]; data[o + 2] = productRgb[2]; data[o + 3] = 255;
        }
      }
      // Corner mark in bottom-right.
      for (let y = 108; y < 122; y++) {
        for (let x = 102; x < 122; x++) {
          const o = (y * w + x) * 4;
          data[o] = badgeRgb[0]; data[o + 1] = badgeRgb[1]; data[o + 2] = badgeRgb[2]; data[o + 3] = 255;
        }
      }
      return { id, name: id, role: 'source', ...encodeGeneralImagePixels(w, h, data)! };
    }

    const photo1 = makeStudioProductAsset('photo-1', [55, 95, 165], [210, 35, 35]);
    const photo2 = makeStudioProductAsset('photo-2', [150, 70, 50], [35, 35, 200]);
    const photo3 = makeStudioProductAsset('photo-3', [60, 140, 80], [200, 120, 20]);
    const { sam31 } = createSam31Harness(128, 128);
    // Override person check to return 0 people so studio products run cleanly.
    const studioSam31 = {
      ...sam31,
      segment: async (req: Sam31Request): Promise<Sam31Response> => ({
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
      }),
    };

    const planModesSeen: string[] = [];
    let sawOverlayOnPlan = false;
    let sawStartingProgramOnPlan = false;
    const propose: GeneralImageWorkerBackend['propose'] = async req => {
      const mode = req.layerProgram?.mode ?? 'legacy';
      planModesSeen.push(mode);
      if (mode === 'review') {
        return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
      }
      if (mode === 'plan') {
        if (req.previews.some(p => p.assetId === GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID)) {
          sawOverlayOnPlan = true;
        }
        if (req.layerProgram?.startingProgram) {
          sawStartingProgramOnPlan = true;
          expect(req.layerProgram.startingProgramInfo?.templateId).toBe('remembered-edit');
          // Prior vision wording stays in local memory while the planner receives static labels.
          expect(req.layerProgram.startingProgram.intent[0]?.say).toBe(COPY.rememberedStep(1));
          expect(JSON.stringify(req.layerProgram.startingProgram.intent)).not.toContain('Remove the corner badge.');
          expect(JSON.stringify(req.layerProgram.startingProgram)).not.toContain('l-badge');
          const wants240 = req.goal.includes('240');
          const targetEdge = wants240 ? 240 : 200;
          return generalImageTestTurn(req, {
            kind: 'layer-program-diff',
            intent: [{ id: `i-frame-${targetEdge}`, say: `Frame to ${targetEdge}x${targetEdge} square on white.`, layerId: 'reframe' }],
            queries: [],
            removeLayerIds: [],
            upsertPre: [],
            reframe: {
              kind: 'frame',
              width: targetEdge,
              height: targetEdge,
              square: true,
              margin: 0.08,
              marginPixels: null,
              subject: { pick: 1 },
              padding: [255, 255, 255],
            },
            keepReframe: false,
            upsertPost: [],
            summary: `Reuse corner-badge removal and frame to ${targetEdge}x${targetEdge} square.`,
          });
        }
        const cornerPick = req.layerProgram?.scene.parts.find(
          p => p.kind === 'logo' || p.kind === 'mark' || p.kind === 'text',
        )?.pick ?? 3;
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [
            { id: 'i-badge', say: 'Remove the corner badge.', layerId: 'l-badge' },
            { id: 'i-frame', say: 'Frame to 200x200 square on white.', layerId: 'reframe' },
          ],
          queries: [],
          pre: [{
            id: 'l-badge',
            kind: 'patch',
            where: { pick: cornerPick },
            protect: { pick: 1 },
            source: { fill: 'match-ring' },
            detail: 'none',
          }],
          reframe: {
            kind: 'frame',
            width: 200,
            height: 200,
            square: true,
            margin: 0.08,
            marginPixels: null,
            subject: { pick: 1 },
            padding: [255, 255, 255],
          },
          post: [],
          summary: 'Remove corner badge and frame to 200x200 square.',
        });
      }
      return generalImageTestTurn(req, {
        kind: 'layer-program-cannot-meet',
        layerId: null,
        reason: 'Unexpected mode',
        deliverBestDraft: true,
        summary: 'Unexpected mode',
      });
    };

    const port = await freePort();
    activeService = createGeneralImageWorkerService({
      origin: TEST_ORIGIN,
      port,
      token: TEST_TOKEN,
      backend: { status: async () => candidateFixtureStatus, propose, imageEdit: vi.fn() },
      runner: { available: async () => true, experiment: vi.fn(), cancel: async () => {} },
      sam31: studioSam31,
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
    const memory = createProgramMemoryStore();
    const admitKeptProgram = vi.spyOn(memory, 'admitKeptProgram');
    const publish = vi.fn<GeneralImageCanvasPort['publish']>(async () => ({
      status: 'published',
      historyEntryId: 'hist-mem-1',
      layerId: 'layer-mem-1',
      form: 'replacement',
      binding: { documentId: 'doc-mem', revision: 1, generation: 1 },
      sourceKey: 'k-mem-1',
    }));
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish };
    const controller = createGeneralImageTaskController(worker, canvas, { programMemory: memory });

    // 1. Photo 1: Plan runs (with numbered parts overlay), Keep admits generalized RoleProgram to memory.
    await controller.start({
      goal: 'Remove the corner badge and frame to 200x200 square on white.',
      assets: [photo1],
      binding: { documentId: 'doc-mem', revision: 1, generation: 1 },
      sourceKey: 'k-mem-1',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });
    expect(controller.getSnapshot().phase).toBe('ready');
    expect(sawOverlayOnPlan).toBe(true);
    expect(planModesSeen.filter(m => m === 'plan')).toHaveLength(1);
    expect(memory.list()).toHaveLength(0); // Nothing admitted before Keep!

    publish.mockResolvedValueOnce({ status: 'invalid' });
    expect(await controller.keep()).toEqual({ status: 'invalid' });
    expect(admitKeptProgram).not.toHaveBeenCalled();
    expect(memory.list()).toHaveLength(0);

    const kept = await controller.keep();
    expect(kept.status).toBe('published');
    expect(admitKeptProgram).toHaveBeenCalledOnce();
    // Allow microtask admission to settle.
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(memory.list()).toHaveLength(1);
    const admittedEntry = memory.list()[0]!;
    expect(admittedEntry.goalShape.actions).toContain('frame');
    expect(
      admittedEntry.goalShape.actions.includes('remove-corner-marks')
      || admittedEntry.goalShape.actions.includes('remove-margin-text'),
    ).toBe(true);

    // 2. Photo 2 (second distinct photo): single-Keep memory is NOT yet eligible for 0-plan-token reuse,
    //    so Plan receives it as a startingProgram with static intent labels, and Keeping qualifies it on 2 photos!
    const plansBeforePhoto2 = planModesSeen.filter(m => m === 'plan').length;
    await controller.start({
      goal: 'Remove corner badge and frame to 200x200 square on white.',
      assets: [photo2],
      binding: { documentId: 'doc-mem-2', revision: 1, generation: 1 },
      sourceKey: 'k-mem-2',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });
    const snap2 = controller.getSnapshot();
    expect(snap2.phase).toBe('ready');
    expect(sawStartingProgramOnPlan).toBe(true);
    expect(snap2.layerProgram?.intent[0]?.say).toBe(COPY.rememberedStep(1));
    expect(planModesSeen.filter(m => m === 'plan').length).toBe(plansBeforePhoto2 + 1);
    const kept2 = await controller.keep();
    expect(kept2.status).toBe('published');
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(memory.list()).toHaveLength(1);
    expect(memory.list()[0]?.qualifiedPhotoHashes).toHaveLength(2);

    // 3. Photo 3 (third distinct photo, exact same role/goal shape after 2-photo qualification): runs at 0 Plan calls!
    const photo2b = makeStudioProductAsset('photo-2b', [160, 92, 68], [190, 45, 45]);
    const plansBeforePhoto3Exact = planModesSeen.filter(m => m === 'plan').length;
    await controller.start({
      goal: 'Remove corner badge and frame to 200x200 square on white.',
      assets: [photo2b],
      binding: { documentId: 'doc-mem-2b', revision: 1, generation: 1 },
      sourceKey: 'k-mem-2b',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });
    const snap2b = controller.getSnapshot();
    expect(snap2b.phase).toBe('ready');
    expect(snap2b.layerProgram?.intent[0]?.say).toBe(COPY.rememberedStep(1));
    expect(memory.list()[0]?.lastFailureReason).toBeUndefined();
    expect(memory.list()[0]?.successCount).toBe(3);
    expect(planModesSeen.filter(m => m === 'plan').length).toBe(plansBeforePhoto3Exact);
    expect(snap2b.candidates[0]?.pixels.width).toBe(200);
    expect(snap2b.candidates[0]?.pixels.height).toBe(200);

    // 4. Photo 4 (near match: 240x240 instead of 200x200): Plan receives startingProgram and edits via layer-program-diff!
    sawStartingProgramOnPlan = false;
    await controller.start({
      goal: 'Remove corner badge and frame to 240x240 square on white.',
      assets: [photo3],
      binding: { documentId: 'doc-mem-3', revision: 1, generation: 1 },
      sourceKey: 'k-mem-3',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });
    const snap3 = controller.getSnapshot();
    expect(snap3.phase).toBe('ready');
    expect(sawStartingProgramOnPlan).toBe(true);
    expect(snap3.candidates[0]?.pixels.width).toBe(240);
    expect(snap3.candidates[0]?.pixels.height).toBe(240);
    controller.dispose();
  });
});
