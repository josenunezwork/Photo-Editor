import { createServer } from 'node:net';
import { cornerProtectionCounts } from '@/lib/automation/generalImage/matteExpr';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID } from '@/lib/automation/generalImage/layerProgramOverlay';
import { measureFrameMarginsCheck } from '@/lib/automation/generalImage/measuredVerification';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type {
  GeneralImageAsset,
  GeneralImageCanvasPort,
  GeneralImageModelRequest,
} from '@/lib/automation/generalImage/types';
import {
  SAM31_CHECKPOINT_SHA256,
  SAM31_MODEL_ID,
  SAM31_VERSION,
  type Sam31Request,
  type Sam31Response,
  type Sam31Status,
} from '@/lib/segmentation/sam31Protocol';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend } from './service';

const TEST_ORIGIN = 'http://127.0.0.1:6310';
const TEST_TOKEN = 'e'.repeat(64);

function makeStudioPhoto(width: number, height: number): GeneralImageAsset {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      const inProduct = x >= Math.floor(width * 0.28) && x < Math.floor(width * 0.72)
        && y >= Math.floor(height * 0.24) && y < Math.floor(height * 0.76);
      rgba[off] = inProduct ? 55 : 232;
      rgba[off + 1] = inProduct ? 92 : 230;
      rgba[off + 2] = inProduct ? 148 : 226;
      rgba[off + 3] = 255;
    }
  }
  const encoded = encodeGeneralImagePixels(width, height, rgba);
  if (!encoded) throw new Error('Failed to encode studio photo.');
  return { id: 'source', name: 'studio.png', role: 'source', ...encoded };
}

function makeCanvasPort(source: GeneralImageAsset): GeneralImageCanvasPort {
  return {
    capture: async () => ({
      asset: source,
      binding: { documentId: 'doc-plan-inputs', revision: 1, generation: 1 },
      sourceKey: 'source-key-plan-inputs',
    }),
    publish: async () => ({
      status: 'published',
      form: 'replacement',
      historyEntryId: 'hist-1',
      layerId: 'layer-published',
      binding: { documentId: 'doc-plan-inputs', revision: 2, generation: 1 },
      sourceKey: 'source-key-plan-inputs-2',
    }),
  };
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

function makeZeroPeopleSam() {
  const readyStatus: Sam31Status = {
    version: SAM31_VERSION,
    state: 'ready',
    modelId: SAM31_MODEL_ID,
    checkpointSha256: SAM31_CHECKPOINT_SHA256,
    backend: 'mps',
    capabilities: ['interactive', 'text'],
  };
  return {
    snapshot: () => readyStatus,
    status: async () => readyStatus,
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
    close: async () => {},
  };
}

let activeService: ReturnType<typeof createGeneralImageWorkerService> | undefined;
const originalFetch = globalThis.fetch;

afterEach(async () => {
  globalThis.fetch = originalFetch;
  vi.unstubAllGlobals();
  await activeService?.close();
  activeService = undefined;
});

function stubWorkerFetch(port: number) {
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const rewritten = rawUrl.replace(/^http:\/\/127\.0\.0\.1:\d+/, `http://127.0.0.1:${port}`);
    const headers = new Headers(init?.headers ?? {});
    if (!headers.has('Origin')) headers.set('Origin', TEST_ORIGIN);
    return originalFetch(rewritten, { ...init, headers });
  }) as typeof fetch;
}

describe('LayerProgram Plan inputs (numbered overlay, qualifiedMethods, Open v6 0-token compile)', () => {
  it('attaches numbered-parts overlay preview and ranked scene.qualifiedMethods to Plan requests through the HTTP worker', async () => {
    const source = makeStudioPhoto(96, 96);
    const qualified = await handBuiltMethodVersion({
      name: 'Catalogue White Square',
      request: '128 x 128 white square with 10% margin and clean white backdrop',
      size: { width: 128, height: 128 },
      margin: 0.1,
      background: '#ffffff',
      shadow: 'remove',
      logos: { policy: 'keep' },
    });
    const port = await freePort();
    const capturedRequests: GeneralImageModelRequest[] = [];
    const propose: GeneralImageWorkerBackend['propose'] = async req => {
      capturedRequests.push(req);
      if (req.layerProgram?.mode === 'plan') {
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'intent-1', say: 'Brighten the product slightly.', layerId: 'adj-product' }],
          queries: [],
          pre: [
            {
              id: 'adj-product',
              kind: 'adjust',
              where: { part: 'product' },
              node: { type: 'exposure', params: { exposure: 0.4 } },
            },
          ],
          reframe: null,
          post: [],
          summary: 'Applied gentle exposure lift to the product.',
        });
      }
      return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
    };

    activeService = createGeneralImageWorkerService({
      origin: TEST_ORIGIN,
      port,
      token: TEST_TOKEN,
      backend: { status: async () => candidateFixtureStatus, propose, imageEdit: vi.fn() },
      runner: { available: async () => true, experiment: vi.fn(), cancel: async () => {} },
    });
    await activeService.listen();
    stubWorkerFetch(port);

    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${TEST_TOKEN}`);
    const controller = createGeneralImageTaskController(worker, makeCanvasPort(source));
    await controller.start({
      goal: 'Apply catalogue white square style and brighten the product slightly',
      assets: [source],
      binding: { documentId: 'doc-plan-inputs', revision: 1, generation: 1 },
      sourceKey: 'source-key-plan-inputs',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 500_000,
      selectedMethods: [qualified],
    });

    const view = controller.getSnapshot();
    expect(view.phase).toBe('ready');
    const planReq = capturedRequests.find(r => r.layerProgram?.mode === 'plan');
    expect(planReq).toBeDefined();
    expect(planReq!.previews.map(p => p.assetId)).toContain('source');
    expect(planReq!.previews.map(p => p.assetId)).toContain(GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID);
    expect(planReq!.layerProgram?.scene.qualifiedMethods).toHaveLength(1);
    expect(planReq!.layerProgram?.scene.qualifiedMethods?.[0]?.methodId).toBe(qualified.methodId);
    expect(planReq!.layerProgram?.scene.qualifiedMethods?.[0]?.name).toBe('Catalogue White Square');
  });

  it('compiles a qualified v6 method hit at Open to a LayerProgram and delivers a draft at 0 Plan model calls', async () => {
    const source = makeStudioPhoto(96, 96);
    const protectionBefore = cornerProtectionCounts();
    const v6Method = await handBuiltMethodVersion({
      name: 'Catalogue White Square',
      request: '128 x 128 white square with 10% margin and clean white backdrop',
      size: { width: 128, height: 128 },
      margin: 0.1,
      background: '#ffffff',
      shadow: 'remove',
      logos: { policy: 'keep' },
    });
    const port = await freePort();
    const capturedRequests: GeneralImageModelRequest[] = [];
    let changedSizeRequested = false;
    const propose: GeneralImageWorkerBackend['propose'] = async req => {
      capturedRequests.push(req);
      if (req.layerProgram?.mode === 'plan') {
        if (!changedSizeRequested) throw new Error('The selected look should run without Plan.');
        const framing = {
          intent: [{ id: 'frame-160', say: 'Frame to 160 × 160 px.', layerId: 'reframe' }],
          queries: [],
          reframe: {
            kind: 'frame' as const, width: 160, height: 160, square: true,
            margin: 0.1, marginPixels: null, subject: { part: 'product' }, padding: [255, 255, 255] as const,
          },
          summary: 'Frame to the requested size.',
        };
        return generalImageTestTurn(req, req.layerProgram.startingProgram
          ? { kind: 'layer-program-diff', ...framing, removeLayerIds: [], upsertPre: [], upsertPost: [], keepReframe: false }
          : { kind: 'layer-program-plan', ...framing, pre: [], post: [] });
      }
      return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
    };

    activeService = createGeneralImageWorkerService({
      origin: TEST_ORIGIN,
      port,
      token: TEST_TOKEN,
      backend: { status: async () => candidateFixtureStatus, propose, imageEdit: vi.fn() },
      runner: { available: async () => true, experiment: vi.fn(), cancel: async () => {} },
      sam31: makeZeroPeopleSam(),
    });
    await activeService.listen();
    stubWorkerFetch(port);

    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${TEST_TOKEN}`);
    const controller = createGeneralImageTaskController(worker, makeCanvasPort(source));
    const task = {
      goal: 'Apply the catalogue white square look to this product photo',
      assets: [source],
      binding: { documentId: 'doc-plan-inputs', revision: 1, generation: 1 },
      sourceKey: 'source-key-plan-inputs',
      sharePreviews: false,
      maxImageCostMicros: 0,
      maxModelCostMicros: 500_000,
      selectedMethods: [v6Method],
    };
    await controller.start(task);

    const view = controller.getSnapshot();
    expect(view.phase).toBe('ready');
    expect(view.modelCalls).toBe(0);
    expect(capturedRequests.filter(r => r.layerProgram?.mode === 'plan')).toHaveLength(0);
    expect(capturedRequests).toHaveLength(0);
    expect(view.candidates.length).toBeGreaterThanOrEqual(1);
    const selected = view.candidates.find(c => c.id === view.selectedCandidateId);
    expect(selected).toBeDefined();
    expect(selected!.pixels.width).toBe(128);
    expect(selected!.pixels.height).toBe(128);
    const reframe = view.layerProgram?.reframe;
    expect(reframe?.kind).toBe('frame');
    if (reframe?.kind !== 'frame') throw new Error('Saved Look did not retain its frame.');
    const margins = measureFrameMarginsCheck({ width: selected!.pixels.width, height: selected!.pixels.height,
      data: decodeGeneralImagePixels(selected!.pixels)! }, reframe);
    expect(margins.ok).toBe(true);
    expect(margins.observedMargins).not.toBeNull();
    const minimum = Math.min(...Object.values(margins.observedMargins!));
    expect(minimum).toBeGreaterThanOrEqual(9);
    expect(minimum).toBeLessThanOrEqual(17);
    expect(cornerProtectionCounts().shadowRefsFiltered).toBeGreaterThan(protectionBefore.shadowRefsFiltered);
    console.info('saved-Look backdrop protection', JSON.stringify({ before: protectionBefore,
      after: cornerProtectionCounts(), phase: view.phase, margins }));

    changedSizeRequested = true;
    await controller.start({ ...task, goal: 'Apply the Catalogue White Square look at 160 × 160 px.', sourceKey: 'source-key-resized-look' });
    expect(capturedRequests.filter(r => r.layerProgram?.mode === 'plan')).toHaveLength(1);
    const changed = controller.getSnapshot();
    expect(changed.phase).toBe('ready');
    expect(changed.candidates.find(c => c.id === changed.selectedCandidateId)?.pixels).toMatchObject({ width: 160, height: 160 });
    controller.dispose();
  });
});
