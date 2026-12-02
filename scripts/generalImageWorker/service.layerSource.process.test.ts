import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createServer } from 'node:net';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTier0SceneModel, createScenePartMaskHandle, pixelBoxToNormalizedBox } from '@/lib/automation/generalImage/sceneModel';
import type { NormRect, PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { ScenePartKind } from '@/lib/automation/generalImage/sceneModelTypes';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import { issueLayerProgramFrameKeep } from '@/lib/automation/generalImage/layerProgramKeep';
import { renderRetainedOperationRaster } from '@/lib/automation/generalImage/operationPlanRunner';
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import * as workerSources from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import * as spendLedger from '@/automationRuntime/generalImage/generalImageSpendLedger';
import { adaptResolveMatteForRunner, createSceneModelQueryResolver } from '@/automationRuntime/generalImage/layerProgramFlow';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import {
  GENERAL_IMAGE_DONOR_PHASE_REFUSAL,
  GENERAL_IMAGE_LAYER_SOURCES_HEADER,
  parseGeneralImageLayerSourceRequest,
  type GeneralImageWorkerLayerSourceKind,
} from '@/lib/automation/generalImage/layerSourceProtocol';
import type { GeneralImageLayerProgramPlanReply } from '@/lib/automation/generalImage/layerProgramContract';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { bytesToBase64, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { CANDIDATE_CONTACT_SHEET_ID } from '@/lib/automation/generalImage/reviewContract';
import { proposeLayerCandidates, runLayerCompetition } from '@/lib/automation/generalImage/sources/compete';
import { parseGeneralImageExperimentRequest, parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { GeneralImageRuntimeUnavailableError, IMAGE_SANDBOX_MEMORY_MESSAGE } from './dockerRunner';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageExperimentOutcome,
  type GeneralImageExperimentRequest,
  type GeneralImageModelRequest,
  type GeneralImageProposal,
  type GeneralImageServiceRequest,
} from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';
import { prepareGeneralImageProgram } from './pythonPreludes';
import { executeWorkerLayerSource } from './layerSourceExecutor';
import {
  GENERAL_IMAGE_INPAINT_HELPER_REVISION,
  GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
  qualifiedGeneralImagePythonTools,
} from './pythonToolContext';
import { forge, resolveSafeDevPhotoPath } from '../engine-eval/forge';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerBackend } from './service';
import { createImageProviderFallback } from './imageProviderFallback';
import { createGeneralImageMixedBackend } from './mixedBackend';
import { ImageServiceFailure } from './imageServiceFailure';

const execFileAsync = promisify(execFile);

const TEST_ORIGIN = 'http://127.0.0.1:6309';
const TEST_TOKEN = 'e'.repeat(64);
const WORKER_IMAGE_ID = `sha256:${'a'.repeat(64)}`;

/**
 * Minimal in-process Python harness mirroring the container's bootstrap contract so tests execute
 * the real Python solvers (`donorInpaint.py`, `recolorToTarget.py`, `measuredMarkRemoval.py`,
 * `floorShadowComposite.py`, etc.) without mocking or aliasing Sources.
 */
const PYTHON_BOOTSTRAP = `
import base64, json, sys
import numpy as np

payload = json.loads(sys.stdin.read())
images = {}
source_id = None
for asset in payload["assets"]:
    raw = base64.b64decode(asset["rgbaBase64"])
    arr = np.frombuffer(raw, dtype=np.uint8).reshape((asset["height"], asset["width"], 4)).copy()
    images[asset["id"]] = arr
    if asset["role"] == "source" and source_id is None:
        source_id = asset["id"]

ns = {}
exec(compile(payload["program"], "<worker-layer-source>", "exec"), ns)
res = ns["edit"](images, {"sourceAssetId": source_id})
pixels = np.asarray(res["pixels"], dtype=np.uint8)
out = {
    "kind": "candidate",
    "pixels": {
        "width": int(pixels.shape[1]),
        "height": int(pixels.shape[0]),
        "rgbaBase64": base64.b64encode(pixels.tobytes()).decode("ascii"),
    },
    "report": {
        "summary": str(res.get("summary", "ok")),
        "measurements": {str(k): float(v) for k, v in dict(res.get("measurements", {})).items() if isinstance(v, (int, float))},
    },
}
sys.stdout.write(json.dumps(out))
`;

function createRealPythonRunner(options: { readonly includeLama?: boolean; readonly qualified?: boolean } = {}): GeneralImageComputeRunner {
  const qualified = options.qualified ?? true;
  const tools = qualified
    ? qualifiedGeneralImagePythonTools({
        imageId: WORKER_IMAGE_ID,
        revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
        ...(options.includeLama ? { inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION } : {}),
      })
    : null;
  return {
    available: async () => true,
    qualifiedPythonTools: () => tools,
    async experiment(request: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentOutcome> {
      // Enforce the same closed protocol check that `GeneralImageDockerRunner.experiment` applies.
      if (!parseGeneralImageExperimentRequest(request)) {
        throw new GeneralImageRuntimeUnavailableError();
      }
      const prepared = prepareGeneralImageProgram(request.program);
      if (!prepared) {
        return { kind: 'refused', diagnostic: { stage: 'compile', code: 'resource-limit', exceptionClass: null, programLine: null } };
      }
      const child = execFileAsync('python3', ['-I', '-c', PYTHON_BOOTSTRAP], {
        maxBuffer: 32 * 1024 * 1024,
        signal,
      });
      child.child.stdin?.end(JSON.stringify({ program: prepared.program, assets: request.assets }));
      const { stdout } = await child;
      return JSON.parse(stdout) as GeneralImageExperimentOutcome;
    },
    cancel: async () => {},
  };
}

function makePeriodicStripedPhoto(width: number, height: number, grainAmplitude = 0): {
  readonly asset: GeneralImageAsset;
  readonly cleanData: Uint8Array;
  readonly markBox: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
} {
  const cleanData = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    // Periodic horizontal louver stripes (period 12 px) across the full photo.
    const phase = y % 12;
    const base = phase < 4 ? 72 : phase < 8 ? 168 : 132;
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      const shade = Math.round(x * 0.08);
      const grain = grainAmplitude > 0
        ? (((x * 37 + y * 73 + (x ^ y) * 19) % (grainAmplitude * 2 + 1)) - grainAmplitude)
        : 0;
      cleanData[o] = Math.max(0, Math.min(255, base + shade + grain));
      cleanData[o + 1] = Math.max(0, Math.min(255, base + 8 + shade + grain));
      cleanData[o + 2] = Math.max(0, Math.min(255, base + 16 + shade + grain));
      cleanData[o + 3] = 255;
    }
  }
  const marked = cleanData.slice();
  // Stamp a bright red 22x22 mark (> 12 px so a narrow ROI donor fails without fullPhoto!).
  const markBox = { x: 54, y: 48, width: 22, height: 22 };
  for (let y = markBox.y; y < markBox.y + markBox.height; y += 1) {
    for (let x = markBox.x; x < markBox.x + markBox.width; x += 1) {
      const o = (y * width + x) * 4;
      marked[o] = 230; marked[o + 1] = 24; marked[o + 2] = 28; marked[o + 3] = 255;
    }
  }
  const encoded = encodeGeneralImagePixels(width, height, marked)!;
  return {
    asset: { id: 'source', name: 'Louvered cabinet', role: 'source', ...encoded },
    cleanData,
    markBox,
  };
}

function makeStudioProductPhoto(width: number, height: number): GeneralImageAsset {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      const inProduct = x >= 28 && x < 100 && y >= 20 && y < 108;
      if (inProduct) {
        // Warm tan metal cabinet with subtle horizontal shading.
        const shade = Math.round(((x - 28) / 72) * 18);
        data[o] = 196 - shade;
        data[o + 1] = 162 - shade;
        data[o + 2] = 114 - shade;
        data[o + 3] = 255;
      } else {
        data[o] = 252; data[o + 1] = 252; data[o + 2] = 252; data[o + 3] = 255;
      }
    }
  }
  const encoded = encodeGeneralImagePixels(width, height, data)!;
  return { id: 'source', name: 'Tan cabinet', role: 'source', ...encoded };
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

async function startLoopbackWorker(options: {
  readonly runner: GeneralImageComputeRunner;
  readonly propose: GeneralImageWorkerBackend['propose'];
  readonly localSkills?: boolean;
  readonly imageProviders?: ReturnType<typeof createImageProviderFallback>;
}) {
  const port = await freePort();
  const planner: GeneralImageWorkerBackend = {
    status: async () => candidateFixtureStatus,
    propose: options.propose,
    imageEdit: vi.fn(),
  };
  const providers = options.imageProviders;
  activeService = createGeneralImageWorkerService({
    origin: TEST_ORIGIN,
    port,
    token: TEST_TOKEN,
    experimentalLocalSkills: options.localSkills ?? true,
    backend: providers ? createGeneralImageMixedBackend({
      planner, imageService: providers.service, providerRefusal: providers.refusal,
    }) : planner,
    runner: options.runner,
  });
  await activeService.listen();
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  // Route the browser client's fixed default worker origin to this test's ephemeral loopback listener.
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const rewritten = rawUrl.replace('http://127.0.0.1:48732', `http://127.0.0.1:${port}`);
    const headers = new Headers(init?.headers);
    if (!headers.has('Origin')) headers.set('Origin', TEST_ORIGIN);
    return originalFetch(rewritten, { ...init, headers });
  }) as typeof fetch;
  const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${TEST_TOKEN}`);
  return { worker, port };
}

it.each(['gemini', 'openai'] as const)('keeps a local first plan and dispatches regional holds through the loopback worker (%s)', async provider => {
  const { asset, markBox: roi, cleanData } = makePeriodicStripedPhoto(128, 128);
  const size = { width: asset.width, height: asset.height };
  const alpha = new Uint8Array(roi.width * roi.height).fill(255);
  const maskPixels = new Uint8Array(asset.width * asset.height);
  const brushPixels = new Uint8Array(maskPixels.length * 4);
  for (let y = roi.y; y < roi.y + roi.height; y++) {
    maskPixels.fill(255, y * asset.width + roi.x, y * asset.width + roi.x + roi.width);
    brushPixels.fill(255, (y * asset.width + roi.x) * 4, (y * asset.width + roi.x + roi.width) * 4);
  }
  const mask: GeneralImageAsset = { id: 'mask', name: 'Brushed sticker', role: 'mask',
    ...encodeGeneralImagePixels(size.width, size.height, brushPixels)! };
  const gemini = { provider: 'gemini', model: 'gemini-nano-banana-2.1',
    maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-full-frame-auto-v4' };
  const openai = { provider: 'openai', model: 'gpt-image-1',
    executionRevision: 'openai-image-png-v5', maxCostMicrosPerCall: 1_500_000 };
  const descriptor = provider === 'gemini' ? gemini : openai;
  const hold = 150_000;
  const allowance = 2_000_000;
  const settled = encodeGeneralImagePixels(asset.width, asset.height, cleanData)!;
  const imageEdit = vi.fn(async (request: GeneralImageServiceRequest) => {
    if (request.maxCostMicros < 100_000) throw new ImageServiceFailure('billing', 'notSent');
    return { pixels: settled, summary: 'Offline crop receipt.', measurements: {},
      chargedMicros: request.maxCostMicros, costStatus: 'upper-bound' as const };
  });
  const routes = createImageProviderFallback(['gemini', 'openai'], name => ({
    status: async () => {
      if (name === 'gemini' && provider === 'openai') throw new ImageServiceFailure('model-unavailable', 'notSent');
      return name === 'gemini' ? gemini : openai;
    },
    imageEdit,
  }));
  const propose = vi.fn<GeneralImageWorkerBackend['propose']>(async request => generalImageTestTurn(request,
    request.layerProgram?.mode === 'review'
      ? { kind: 'layer-program-review', findings: [], summary: 'Looked good.' }
      : { kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: 'Clean the mark locally.',
        intent: [{ id: 'edit', layerId: 'patch', say: 'Remove the sticker.' }],
        pre: [{ id: 'patch', kind: 'patch', where: { pick: 1 }, detail: 'none', source: { fill: [104, 112, 116] } }] }));
  const { worker } = await startLoopbackWorker({ runner: createRealPythonRunner(), propose, imageProviders: routes });
  const ledgerFactory = vi.spyOn(spendLedger, 'createGeneralImageSpendLedger');
  const sourceFactory = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources');
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
    layerProgramHooks: {
      buildSceneAndAtlas: () => ({
        scene: { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
          logoReference: false, upscale: false, generativeEditAvailable: true,
          parts: [{ id: 'sticker', pick: 1, kind: 'mark', label: 'Sticker', reliable: true,
            box: pixelBoxToNormalizedBox(roi, size) }] },
        atlas: { workingSize: size, nativeSize: size, getMask: () => maskPixels,
          isReliable: () => true, listParts: () => ['sticker'], listPicks: () => [1] },
      }),
    },
  });
  try {
    await controller.start({ goal: 'Remove this sticker', assets: [asset, mask], areaEdit: true, areaOrigin: 'person', requireInitialPlan: true,
      binding: { documentId: 'striped-panel', revision: 1, generation: 1 },
      sourceKey: 'striped', sharePreviews: false, maxImageCostMicros: allowance, maxModelCostMicros: 2_000_000 });
    const local = controller.getSnapshot();
    expect(local.selectedCandidateId, local.error ?? local.summary).not.toBeNull();
    expect(propose).toHaveBeenCalledOnce();
    expect(propose.mock.calls[0]![0]).toMatchObject({
      imageService: descriptor, imageServicesAllowed: true, layerProgram: { refusedRungs: ['source:generative'] },
    });
    expect(imageEdit).not.toHaveBeenCalled();

    const ledger = ledgerFactory.mock.results[0]!.value as ReturnType<typeof spendLedger.createGeneralImageSpendLedger>;
    const { dispatchGenerativeSource } = sourceFactory.mock.calls[0]![1];
    const request = { prompt: 'Continue the striped surface inside the region.', refs: [], ring: new Uint8Array(alpha.length),
      rgbCrop: { width: roi.width, height: roi.height, roi, data: new Uint8Array(alpha.length * 4) }, alpha };
    const admitted = 13;
    for (let call = 0; call < admitted; call++) {
      // Isolate task allowance from the independent one-paid-image policy for each authorized turn.
      ledger.startTurn(1);
      await expect(dispatchGenerativeSource({ ...request, cropOnly: true }, null)).resolves.toMatchObject({ roi });
      expect(imageEdit.mock.lastCall?.[0].maxCostMicros).toBe(hold);
    }
    expect(imageEdit.mock.calls.map(([input]) => input.maxCostMicros)).toEqual(Array(admitted).fill(hold));
    expect(imageEdit.mock.calls.every(([input]) => input.cropOnly && input.quality === 'low' && input.imageService?.provider === provider)).toBe(true);
    expect((await worker.spendLedger!(local.assignmentId!, new AbortController().signal)).assignment).toMatchObject({
      allowanceMicros: allowance, settledMicros: admitted * hold, heldMicros: 0, remainingMicros: 50_000,
      calls: Array.from({ length: admitted }, () => expect.objectContaining({ reservedMicros: hold, status: 'settled' })),
    });
    ledger.startTurn(1);
    await expect(dispatchGenerativeSource(request, null)).rejects.toMatchObject({ sourceKind: 'source:generative' });
    expect(imageEdit).toHaveBeenCalledTimes(admitted);
    await expect(dispatchGenerativeSource({ ...request, cropOnly: true }, null)).rejects.toMatchObject({ sourceKind: 'source:generative' });
    expect(imageEdit.mock.lastCall?.[0].maxCostMicros).toBe(50_000);
    console.info(`loopback ${provider}: reached=${admitted + 2} triggered=${admitted} adversarialRejected=2`);
  } finally {
    controller.dispose();
    ledgerFactory.mockRestore();
    sourceFactory.mockRestore();
  }
});

const groundingReceiptReplays = [
  {
    taskId: 'H07',
    photo: '93-vented-single-tier-3wide-71352tn-u_f.jpg',
    goal: 'Make the tan locker paint read as slate blue #52677B with the original shading. Leave the recessed silver handles, white background and logo alone.',
    plan: {
      kind: 'layer-program-plan',
      intent: [{ id: 'paint', layerId: 'recolor-locker', say: 'Recolor the tan locker paint to slate blue with original shading.' }],
      queries: [
        { id: 'locker', query: { kind: 'find', noun: 'tan locker bank', count: 'one' } },
        { id: 'handles', query: { kind: 'find', noun: 'recessed silver handles', count: 'all', within: { part: 'locker' } } },
      ],
      pre: [{
        id: 'recolor-locker', kind: 'patch', where: { part: 'locker' }, protect: { part: 'handles' },
        source: { op: 'recolor-surface', params: { left: 2660, top: 410, right: 7600, bottom: 9290, red: 82, green: 103, blue: 123 } },
        detail: 'preserve-hf',
      }],
      post: [], reframe: null, summary: 'Recolor the tan locker paint while preserving the handles and surroundings.',
    },
    target: { left: 2680, top: 430, right: 7570, bottom: 8710 },
    secondary: [{ left: 3680, top: 4120, right: 4180, bottom: 4880 }],
    detectorLabel: 'recessed silver handles',
  },
  {
    taskId: 'H09',
    photo: '68-Band-room-3.jpg',
    goal: 'Isolate the distant white locker bank on opaque white for the catalogue. Remove stands, chairs and the room. Preserve the arrangement and perspective of the visible lockers.',
    plan: {
      kind: 'layer-program-plan',
      intent: [
        { id: 'remove', layerId: 'remove-occluders', say: 'Inpaint the stands and chairs occluding the distant white locker bank.' },
        { id: 'isolate', layerId: 'isolate-lockers', say: 'Isolate the visible white locker bank on opaque white.' },
      ],
      queries: [
        { id: 'locker', query: { kind: 'find', noun: 'white locker bank', count: 'one' } },
        { id: 'occluders', query: { kind: 'find', noun: 'stands and chairs', count: 'all', within: { part: 'locker' } } },
      ],
      pre: [
        { id: 'remove-occluders', kind: 'patch', where: { part: 'occluders' }, source: { inpaint: 'lama' }, detail: 'none' },
        { id: 'isolate-lockers', kind: 'patch', where: { not: { part: 'locker' } }, source: { fill: [255, 255, 255] }, detail: 'none' },
      ],
      post: [], reframe: null, summary: 'Remove the occluders and replace the room with opaque white.',
    },
    target: { left: 5150, top: 3810, right: 10000, bottom: 6900 },
    secondary: [{ left: 5950, top: 4975, right: 6310, bottom: 5590 }],
    detectorLabel: 'stands and chairs',
  },
] as const satisfies readonly {
  taskId: string; photo: string; goal: string; plan: GeneralImageLayerProgramPlanReply;
  target: NormRect; secondary: readonly NormRect[]; detectorLabel: string;
}[];

const commonGitDir = (await execFileAsync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'])).stdout.trim();
const receiptPhotos = resolve(process.env.GIMPSHOP_DEV_PHOTOS ?? resolve(dirname(commonGitDir), 'tests/fixtures/photos/smb'), 'lockers');

describe.skipIf(!existsSync(receiptPhotos))('grounding receipt replays through the worker', () => {
  it.each(groundingReceiptReplays)('$taskId reaches a draft and shows the unconfirmed target in ordinary review', async replay => {
    // Run receipts preserve Source parameters and layer IDs but omit the queries and matte algebra.
    const photo = await resolveSafeDevPhotoPath(resolve(receiptPhotos, replay.photo));
    const bytes = await execFileAsync('python3', ['-c', [
      'import struct, sys',
      'from PIL import Image',
      'im = Image.open(sys.argv[1]).convert("RGBA")',
      'im.thumbnail((600, 600))',
      'sys.stdout.buffer.write(struct.pack("<II", *im.size) + im.tobytes())',
    ].join('\n'), photo], { encoding: 'buffer', maxBuffer: 2 * 1024 * 1024 });
    const width = bytes.stdout.readUInt32LE(0);
    const height = bytes.stdout.readUInt32LE(4);
    const source = { id: 'source', name: replay.photo, role: 'source' as const,
      ...encodeGeneralImagePixels(width, height, new Uint8Array(bytes.stdout.subarray(8)))! };
    const detectorMask = ({ left, right, top, bottom }: NormRect, score: number) => {
      const alpha = new Uint8Array(width * height);
      for (let y = Math.floor(top * height / 10000); y < Math.floor(bottom * height / 10000); y++) {
        alpha.fill(255, y * width + Math.floor(left * width / 10000), y * width + Math.floor(right * width / 10000));
      }
      return { alpha, width, height, score, scoreKind: 'detector-confidence' as const };
    };
    const resolveText = vi.fn(async (text: string) => {
      if (text === replay.detectorLabel) return replay.secondary.map(box => detectorMask(box, 0.94));
      if (text === 'handle') return null;
      if (text === 'locker') return [detectorMask(replay.target, replay.taskId === 'H07' ? 0.60 : 0.96)];
      if (text === (replay.taskId === 'H07' ? 'tan locker bank' : 'white locker bank')) return [detectorMask(replay.target, 0.96)];
      return null;
    });
    const sceneModel = buildTier0SceneModel({
      pixels: source, nativeSize: source, documentRevision: replay.taskId, tools: { segmentText: resolveText },
    })!;

    const real = createRealPythonRunner({ includeLama: true });
    const invoked: string[] = [];
    const runner: GeneralImageComputeRunner = {
      ...real,
      async experiment(req, signal) {
        invoked.push(req.program);
        if (!req.program.includes('inpaint_local_region')) return real.experiment(req, signal);
        // Exercise the worker's closed LaMa Source without requiring GPU weights in Vitest.
        return real.experiment({
          ...req,
          program: [
            'def inpaint_local_region(src, mask):',
            '    out = src.copy()',
            '    out[mask, :3] = [235, 235, 235]',
            '    return {"pixels": out, "measurements": {"lamaApplied": 1}}',
            req.program,
          ].join('\n'),
        }, signal);
      },
    };
    const reviews: GeneralImageModelRequest[] = [];
    const { worker } = await startLoopbackWorker({
      runner,
      propose: async req => {
        if (req.layerProgram?.mode === 'plan') return generalImageTestTurn(req, replay.plan);
        const labels = req.layerProgram?.review?.candidateLabels;
        if (labels) return generalImageTestTurn(req, {
          kind: 'layer-program-rank', decision: { winner: labels[0]!, ranking: labels, reason: 'Best unchanged shading.', defectBox: null },
        });
        if (req.layerProgram?.mode === 'review') {
          reviews.push(req);
          return generalImageTestTurn(req, {
            kind: 'layer-program-review',
            findings: replay.taskId === 'H09' ? [{
              layerId: 'isolate-lockers', primitive: 'intent', about: 'intent', result: 'fail',
              box: { left: 1600, top: 1400, right: 2400, bottom: 2400 },
              preExisting: false, matchesControl: false, note: 'The outline includes an unintended part.',
            }] : [],
            summary: 'Reviewed the target contours.',
          });
        }
        return generalImageTestTurn(req, { kind: 'layer-program-cannot-meet', layerId: null, reason: 'Review complete.', deliverBestDraft: true, summary: 'Done.' });
      },
    });
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width, height }, working: { width, height }, backdrop: 'plain', subject: null, tilt: null, corners: [],
            logoReference: false, upscale: false, parts: [], markRemoval: true, inpaintLamaAvailable: true,
            localSkills: 'evaluation', localSkillSegmentation: true,
          },
          atlas: sceneModel.toPartAtlas(),
        }),
        groundQuery: createSceneModelQueryResolver(sceneModel),
      },
    });
    try {
      controller.setPace('until-accepted');
      await controller.start({
        goal: replay.goal, assets: [source], binding: { documentId: replay.taskId, revision: 1, generation: 1 },
        sourceKey: replay.taskId, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
      });
      const snapshot = controller.getSnapshot();
      expect(snapshot.candidates.length, snapshot.error ?? snapshot.summary).toBeGreaterThan(0);
      expect(snapshot.candidates[0]!.pixels).toMatchObject({ width, height });
      if (replay.taskId === 'H09') {
        expect(snapshot.layerProgramVerdict?.doubts).toEqual(expect.arrayContaining([
          expect.objectContaining({ layerId: 'isolate-lockers', about: 'intent', from: 'review', note: 'The outline includes an unintended part.' }),
        ]));
      }
      expect(resolveText.mock.calls.map(([text]) => text)).toContain(replay.plan.queries[0].query.noun);
      expect(invoked.length).toBeGreaterThan(0);
      expect(invoked.some(program => program.includes('inpaint_local_region'))).toBe(replay.taskId === 'H09');
      expect(reviews).toHaveLength(1);
      const request = reviews[0]!;
      expect(request.role).toBe('critic');
      expect(request.layerProgram?.review?.groundingQuestions).toBeUndefined();
      const contract = prepareGeneralImageModelContract(request);
      expect(contract.instructions).toContain('unconfirmed-source-targets');
      expect(contract.instructions).toContain(replay.plan.pre[0].id);
      const overlay = request.previews.find(preview => preview.assetId === 'unconfirmed-source-targets');
      expect(overlay?.dataUrl).toMatch(/^data:image\/png;base64,/);
      expect(overlay?.dataUrl).not.toBe(request.previews.find(preview => preview.assetId === 'overview-before')?.dataUrl);
      expect(canvas.publish).not.toHaveBeenCalled();
    } finally {
      controller.dispose();
    }
  }, 60_000);
});

describe('worker /v1/layer-source real loopback execution & refusal routing', () => {
  it('carries the sandbox memory remedy through the layer-source response', async () => {
    const runner = createRealPythonRunner({ qualified: true, includeLama: true });
    const experiment = vi.fn<GeneralImageComputeRunner['experiment']>(async () => ({
      kind: 'refused', diagnostic: { stage: 'runtime', code: 'resource-limit', exceptionClass: 'MemoryError', programLine: null },
    }));
    const { worker } = await startLoopbackWorker({ runner: { ...runner, experiment }, propose: vi.fn() });
    const photo = makeStudioProductPhoto(64, 64);
    const alpha = Buffer.alloc(64 * 64);
    alpha[24 * 64 + 24] = 255;
    await expect(worker.runLayerSource!({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'memory-limited-fill', kind: 'lama',
      crop: { width: photo.width, height: photo.height, rgbaBase64: photo.rgbaBase64 }, alpha8Base64: alpha.toString('base64'),
    }, new AbortController().signal)).resolves.toMatchObject({ kind: 'refused', reason: IMAGE_SANDBOX_MEMORY_MESSAGE });
    expect(experiment).toHaveBeenCalledOnce();
  });

  it('can return a fill after the old 90-second HTTP deadline', async () => {
    const runner = createRealPythonRunner({ qualified: true, includeLama: true });
    const { worker } = await startLoopbackWorker({
      propose: vi.fn(),
      runner: {
        ...runner,
        async experiment() {
          const elapsed = Date.now() + 91_000;
          vi.spyOn(Date, 'now').mockReturnValue(elapsed);
          return { kind: 'observation', report: { summary: 'Need a wider view of the surrounding area.', measurements: {} } };
        },
      },
    });
    const photo = makeStudioProductPhoto(64, 64);
    const alpha = Buffer.alloc(64 * 64);
    alpha[24 * 64 + 24] = 255;
    try {
      await expect(worker.runLayerSource!({
        version: GENERAL_IMAGE_PROTOCOL, taskId: 'long-fill', kind: 'lama',
        crop: { width: photo.width, height: photo.height, rgbaBase64: photo.rgbaBase64 }, alpha8Base64: alpha.toString('base64'),
      }, new AbortController().signal)).resolves.toMatchObject({ kind: 'refused', reason: 'Need a wider view of the surrounding area.' });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it.each(['socket drop', 'explicit Stop'] as const)('isolates and drains a running fill after %s', async fault => {
    const source = makeStudioProductPhoto(64, 64);
    const mask = Buffer.alloc(64 * 64);
    mask.fill(255, 24 * 64 + 24, 24 * 64 + 36);
    const body = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'local-fill', kind: 'lama', crop: source,
      alpha8Base64: mask.toString('base64') };
    const fixture = createRealPythonRunner({ qualified: true, includeLama: true });
    let enter!: (pid: number) => void;
    let reap!: () => void;
    const entered = new Promise<number>(resolve => { enter = resolve; });
    const reaped = new Promise<void>(resolve => { reap = resolve; });
    let experimentCalls = 0;
    let taskWideCancels = 0;
    const runner: GeneralImageComputeRunner = {
      ...fixture,
      cancel: async () => { taskWideCancels += 1; await reaped; },
      async experiment(_value, signal) {
        experimentCalls += 1;
        const child = spawn(process.execPath, ['-e', `
          process.on('SIGTERM', () => setTimeout(() => process.exit(0), 900));
          setInterval(() => {}, 100);
          console.log('ready');
        `]);
        const abort = () => { child.kill('SIGTERM'); };
        await new Promise<void>((resolve, reject) => {
          child.once('error', reject);
          child.stdout.once('data', () => {
            if (signal.aborted) abort();
            else signal.addEventListener('abort', abort, { once: true });
            enter(child.pid!);
          });
          child.once('close', () => { signal.removeEventListener('abort', abort); resolve(); });
        });
        reap();
        signal.throwIfAborted();
        throw new Error('Expected the fill to be cancelled.');
      },
    };
    const { port } = await startLoopbackWorker({ runner, propose: vi.fn() });
    const correlation = 'f1111111-1111-4111-8111-111111111111';
    const send = (path: string, value: unknown, signal?: AbortSignal) =>
      originalFetch(`http://127.0.0.1:${port}/v1/${path}`, {
        method: 'POST', headers: { Authorization: `Bearer ${TEST_TOKEN}`, Origin: TEST_ORIGIN,
          'Content-Type': 'application/json', 'X-Gimpshop-Request-Id': correlation }, body: JSON.stringify(value), signal,
      });
    const transport = new AbortController();
    const filling = send('layer-source', { ...body, crop: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 } }, transport.signal);
    void filling.catch(() => undefined);
    try {
      const pid = await Promise.race([entered, filling.then(response => { throw new Error(`Unexpected HTTP ${response.status}.`); })]);
      if (fault === 'socket drop') {
        transport.abort();
        await expect(filling).rejects.toMatchObject({ name: 'AbortError' });
      } else {
        const started = performance.now();
        const stopped = await send('cancel', { taskId: body.taskId });
        expect(stopped.status).toBe(202);
        expect(await stopped.json()).toEqual({ retired: true, teardownInFlight: true });
        expect(performance.now() - started).toBeLessThan(500);
        const refused = await filling;
        expect(refused.status).toBe(409);
        const receiptId = stopped.headers.get('X-Gimpshop-Request-Id');
        expect(receiptId).toMatch(/^[a-f0-9]{32}$/);
        expect(refused.headers.get('X-Gimpshop-Request-Id')).toBe(receiptId);
        const receiptUrl = `http://127.0.0.1:${port}/v1/request-receipt/${receiptId}`;
        const unpaired = await originalFetch(receiptUrl, { headers: { Origin: TEST_ORIGIN } });
        expect(unpaired.status).toBe(403);
        await vi.waitFor(async () => {
          const response = await originalFetch(receiptUrl, { headers: { Origin: TEST_ORIGIN, Authorization: `Bearer ${TEST_TOKEN}` } });
          expect(response.status).toBe(200);
          const body = await response.json() as unknown;
          expect(body).toEqual({ receipts: expect.arrayContaining([
            expect.objectContaining({ requestId: receiptId, status: 202 }),
            expect.objectContaining({ requestId: receiptId, status: 409, stages: expect.arrayContaining([
              expect.objectContaining({ stage: 'queue-task', durationMs: expect.any(Number) }),
              expect.objectContaining({ stage: 'sandbox', durationMs: expect.any(Number) }),
            ]) }),
          ]) });
          expect(JSON.stringify(body)).not.toContain(TEST_TOKEN);
          expect(JSON.stringify(body)).not.toContain(correlation);
        });
      }
      await reaped;
      expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
      expect(experimentCalls).toBe(1);
      if (fault === 'socket drop') expect(taskWideCancels).toBe(0);
    } finally {
      transport.abort();
    }
  }, 10_000);
  it.each([false, true])('grounds a rimmed subject when floor surrounds it: %s', async surrounds => {
    const side = 200;
    const subject = new Uint8Array(side * side);
    const floor = new Uint8Array(subject.length);
    const rgba = new Uint8Array(subject.length * 4);
    for (let i = 0; i < subject.length; i++) {
      const y = Math.floor(i / side);
      const distanceSquared = (y - 100) ** 2 + (i % side - 100) ** 2;
      const inside = distanceSquared <= 60 ** 2;
      const rim = inside && distanceSquared >= 57 ** 2;
      const rgb = rim ? [235, 235, 235] : inside ? [40, 60, 140] : [60, 70, 60];
      rgba.set([...rgb, i === 0 ? 193 : 255], i * 4);
      subject[i] = inside ? 255 : 0;
      floor[i] = !inside && (surrounds || y >= 152) ? 255 : 0;
    }
    const { worker } = await startLoopbackWorker({
      runner: createRealPythonRunner(),
      propose: async () => { throw new Error('Local grounding requires no model call.'); },
    });
    const result = await worker.runLayerSource!({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'rimmed-subject', kind: 'ground-composite',
      crop: encodeGeneralImagePixels(side, side, rgba)!,
      subjectAlpha8Base64: Buffer.from(subject).toString('base64'),
      floorAlpha8Base64: Buffer.from(floor).toString('base64'),
      harmonize: 0, contact: 0.5,
    }, AbortSignal.timeout(30_000));
    expect(result.kind).toBe('pixels');
    if (result.kind !== 'pixels') throw new Error(result.reason);
    expect(result.measurements.compositeReached).toBe(1);
    expect(result.measurements.kDarkSharpness).toBeGreaterThanOrEqual(0);
    console.info('Grounding inspection', { reached: result.measurements.compositeReached, triggered: result.measurements.compositeFindings });
    expect(result.measurements.groundApplied).toBe(1);
    expect(result.measurements.shadowPixels).toBeGreaterThan(0);
    if (surrounds) expect(result.measurements.defringePixels).toBe(0);
    else expect(result.measurements.defringePixels).toBeGreaterThan(0);

    const output = decodeGeneralImagePixels(result.pixels)!;
    expect(output.filter((_, i) => i % 4 === 3)).toEqual(rgba.filter((_, i) => i % 4 === 3));
    const outside = (_: number, i: number) => !subject[Math.floor(i / 4)] && !floor[Math.floor(i / 4)];
    expect(output.filter(outside)).toEqual(rgba.filter(outside));
  }, 30_000);

  it('reports a calibrated hard shadow on the grounding route without altering the candidate', async () => {
    const width = 192, height = 160;
    const source = new Uint8Array(width * height * 4);
    const subject = new Uint8Array(width * height);
    const floor = new Uint8Array(subject.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const product = x >= 22 && x < 164 && y >= 28 && y < 96;
      subject[p] = product ? 255 : 0;
      floor[p] = y >= 96 ? 255 : 0;
      source.set(product ? [60, 80, 120, 255] : [145, 145, 145, 255], p * 4);
    }
    const candidate = source.slice();
    for (let y = 96; y < 99; y++) for (let x = 22; x < 164; x++) {
      candidate.set([18, 18, 18, 255], (y * width + x) * 4);
    }
    const { worker } = await startLoopbackWorker({
      runner: {
        ...createRealPythonRunner(),
        experiment: async () => ({
          kind: 'candidate', pixels: encodeGeneralImagePixels(width, height, candidate)!,
          report: { summary: 'Grounded fixture.', measurements: { groundApplied: 1 } },
        }),
      },
      propose: async () => { throw new Error('Local grounding requires no model call.'); },
    });
    const result = await worker.runLayerSource!({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'shadow-step', kind: 'ground-composite',
      crop: encodeGeneralImagePixels(width, height, source)!,
      subjectAlpha8Base64: Buffer.from(subject).toString('base64'),
      floorAlpha8Base64: Buffer.from(floor).toString('base64'), harmonize: 0, contact: 0.6,
    }, AbortSignal.timeout(30_000));
    expect(result.kind).toBe('pixels');
    if (result.kind !== 'pixels') throw new Error(result.reason);
    expect(result.measurements.compositeReached).toBe(1);
    expect(result.measurements.compositeFindings).toBeGreaterThan(0);
    expect(result.measurements.kDarkSharpness).toBeGreaterThanOrEqual(8);
    expect(decodeGeneralImagePixels(result.pixels)).toEqual(candidate);
    console.info('Grounding inspection on a hard shadow', result.measurements);
  });

  it('advertises only runnable worker Sources in X-Gimpshop-Layer-Sources and hides unbacked Sources from Plan', async () => {
    const seenScenes: Array<Record<string, unknown>> = [];
    const { worker, port } = await startLoopbackWorker({
      runner: createRealPythonRunner({ qualified: false }),
      propose: async req => {
        if (req.layerProgram) seenScenes.push(req.layerProgram.scene as unknown as Record<string, unknown>);
        return generalImageTestTurn(req, {
          kind: 'layer-program-cannot-meet',
          layerId: null,
          reason: 'No worker sources available.',
          deliverBestDraft: false,
          summary: 'Done.',
        });
      },
    });

    const statusRes = await originalFetch(`http://127.0.0.1:${port}/v1/status`, {
      headers: { Authorization: `Bearer ${TEST_TOKEN}`, Origin: TEST_ORIGIN },
    });
    expect(statusRes.status).toBe(200);
    expect(statusRes.headers.get(GENERAL_IMAGE_LAYER_SOURCES_HEADER)).toBeNull();

    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas);
    await controller.start({
      goal: 'Recolour the cabinet to navy.',
      assets: [makeStudioProductPhoto(128, 128)],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'k1',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });
    expect(seenScenes).toHaveLength(1);
    expect(seenScenes[0]?.markRemoval).toBeUndefined();
    expect(seenScenes[0]?.localSkills).toBeUndefined();
    expect(seenScenes[0]?.inpaintLamaAvailable).toBeUndefined();
    expect(seenScenes[0]?.inpaintDonorAvailable).toBe(true);
    controller.dispose();
  });

  it('executes full-photo donorInpaint.py through /v1/layer-source on a >12 px periodic mark with 0 outside-matte delta', async () => {
    const { asset, cleanData, markBox } = makePeriodicStripedPhoto(140, 140);
    const seenLayerSources: (readonly GeneralImageWorkerLayerSourceKind[] | undefined)[] = [];
    const { worker } = await startLoopbackWorker({
      runner: createRealPythonRunner({ qualified: true, includeLama: false }),
      propose: async req => {
        if (req.layerProgram?.mode === 'review') {
          return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
        }
        expect(req.layerProgram?.scene.markRemoval).toBe(true);
        expect(req.layerProgram?.scene.inpaintLamaAvailable).toBeUndefined();
        const plan: GeneralImageLayerProgramPlanReply = {
          kind: 'layer-program-plan',
          intent: [{ id: 'i-1', say: 'Remove the red mark over the periodic louvers.', layerId: 'l-donor' }],
          queries: [],
          pre: [{ id: 'l-donor', kind: 'patch', where: { part: 'mark' }, source: { inpaint: 'donor' }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Inpaint using full-photo periodic donor.',
        };
        return generalImageTestTurn(req, plan);
      },
    });

    const st = await worker.status(new AbortController().signal);
    seenLayerSources.push(st.layerSources);
    expect(st.layerSources).toEqual(['recolor-surface', 'remove-mark', 'donor', 'ground-composite']);

    const markMask = new Uint8Array(140 * 140);
    for (let y = markBox.y; y < markBox.y + markBox.height; y += 1) {
      for (let x = markBox.x; x < markBox.x + markBox.width; x += 1) {
        markMask[y * 140 + x] = 255;
      }
    }
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width: 140, height: 140 },
            working: { width: 140, height: 140 },
            backdrop: 'uncertain',
            subject: null,
            tilt: null,
            corners: [],
            logoReference: false,
            upscale: false,
            markRemoval: true,
            inpaintDonorAvailable: true,
            parts: [{ pick: 1, id: 'mark', kind: 'mark', label: 'Red mark', box: { left: 3857, top: 3428, right: 5428, bottom: 5000 }, reliable: true }],
          },
          atlas: {
            workingSize: { width: 140, height: 140 },
            nativeSize: { width: 140, height: 140 },
            getMask: () => markMask,
            isReliable: () => true,
            listPicks: () => [1],
            listParts: () => ['mark'],
          },
        }),
      },
    });

    await controller.start({
      goal: 'Remove the red mark from the louvered panel.',
      assets: [asset],
      binding: { documentId: 'doc-donor', revision: 1, generation: 1 },
      sourceKey: 'k-donor',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });

    const snap = controller.getSnapshot();
    expect(snap.phase).toBe('ready');
    const out = decodeGeneralImagePixels(snap.candidates[0]!.pixels)!;
    const orig = decodeGeneralImagePixels(asset)!;

    // Outside-matte must be byte-exact 0 delta; inside-matte must match the clean periodic stripes closely!
    let maxOutside = 0;
    let insideErrSum = 0;
    let insideCount = 0;
    for (let i = 0; i < markMask.length; i += 1) {
      const o = i * 4;
      if (markMask[i] === 0) {
        for (let ch = 0; ch < 4; ch += 1) {
          maxOutside = Math.max(maxOutside, Math.abs(out[o + ch]! - orig[o + ch]!));
        }
      } else {
        insideErrSum += Math.abs(out[o]! - cleanData[o]!) + Math.abs(out[o + 1]! - cleanData[o + 1]!) + Math.abs(out[o + 2]! - cleanData[o + 2]!);
        insideCount += 1;
      }
    }
    expect(maxOutside).toBe(0);
    // Flat fillMatchRing on stripes would have MAE > 25; real full-photo donorInpaint.py recovers the stripes to MAE < 6!
    expect(insideErrSum / (insideCount * 3)).toBeLessThan(6);
    controller.dispose();
  });

  it('excludes a grounded competing sticker through the real donor wire and preserves protected pixels at native Keep', async () => {
    const size = { width: 252, height: 112 };
    const nativeSize = { width: size.width * 2, height: size.height * 2 };
    const target = { x: 111, y: 43, width: 28, height: 22 };
    const other = { x: 33, y: 47, width: 16, height: 14 };
    const neighbor = { x: 139, y: 55, width: 3, height: 2 };
    const inside = (x: number, y: number, box: PixelRect) =>
      x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
    const makePhoto = (scale: number) => {
      const width = size.width * scale;
      const height = size.height * scale;
      const data = new Uint8Array(width * height * 4);
      for (let j = 0; j < width * height; j += 1) {
        const x = Math.floor((j % width) / scale);
        const y = Math.floor(Math.floor(j / width) / scale);
        const phase = x % 84;
        const value = Math.round(148 + 12 * Math.sin(y / 4.1) + 10 * Math.cos(phase / 4.3))
          + (x >= 168 ? 8 : 0) - (phase >= 13 && phase < 17 ? 42 : 0);
        const rgb = inside(x, y, target) || inside(x, y, neighbor) ? [30, 175, 55] : inside(x, y, other) ? [250, 24, 224] : [value, value, value];
        data.set([...rgb, 255], j * 4);
      }
      return { width, height, data };
    };
    const working = makePhoto(1);
    const native = makePhoto(2);
    const source = { id: 'source', name: 'Repeated bays', role: 'source' as const,
      ...encodeGeneralImagePixels(size.width, size.height, working.data)! };
    const scene = buildTier0SceneModel({ pixels: source, nativeSize, documentRevision: 'donor-read-exclusion' })!;
    const template = scene.listParts()[0]!;
    const register = (name: string, kind: ScenePartKind, box: PixelRect, unreliable?: true) => {
      const alpha = Uint8Array.from({ length: size.width * size.height }, (_, i) =>
        inside(i % size.width, Math.floor(i / size.width), box) ? 255 : 0);
      const { unreliable: _unreliable, ...reliablePart } = template;
      return scene.registerPart({
        ...reliablePart, name, kind, label: name, tier: 1, provenance: 'tier1-mark-stroke',
        bounds: { working: box, native: { x: box.x * 2, y: box.y * 2, width: box.width * 2, height: box.height * 2 },
          normalized: pixelBoxToNormalizedBox(box, size) },
        markCore: alpha, mask: createScenePartMaskHandle({ workingAlpha: alpha, working: size, native: nativeSize }),
        ...(unreliable ? { unreliable } : {}),
      });
    };
    const selected = register('target-sticker', 'mark', target);
    scene.registerPart({ ...selected, name: 'target-alias', provenance: 'derived' });
    register('other-sticker', 'logo', other);
    register('adjacent-ink', 'text', neighbor);
    register('ordinary-vent', 'hardware', { ...other, x: other.x + 168 });
    register('uncertain-mark', 'mark', { ...other, x: other.x + 168 }, true);
    const runner = createRealPythonRunner();
    const experiment = vi.spyOn(runner, 'experiment');
    const { worker } = await startLoopbackWorker({
      runner,
      propose: async () => { throw new Error('A local donor edit needs no model turn.'); },
    });
    const wire = vi.fn(worker.runLayerSource!);
    const runSource = createGeneralImageProgramWorkerSources({ ...worker, runLayerSource: wire }, {
      source, workingBytes: working.data, nativeSize, assets: [source], layerSources: ['donor'], sceneModel: scene,
      taskId: 'donor-read-exclusion', signal: new AbortController().signal, dispatchGenerativeSource: vi.fn(),
    });
    const cache = createLayerRenderCache();
    const render = () => executeLayerProgram({
      program: {
        programId: 'donor-read-exclusion', sourceSha256: 'b'.repeat(64), steerEpoch: 0,
        intent: [{ id: 'remove', say: 'Remove the target sticker.', layerId: 'remove' }],
        queries: [], reframe: null, post: [], attempts: [],
        pre: [{ id: 'remove', kind: 'patch', where: { pick: scene.getPickForPart(selected.name)! }, protect: { part: 'adjacent-ink' },
          source: { inpaint: 'donor' }, detail: 'none' }],
      },
      atlas: scene.toPartAtlas(), cache, target: 'preview', workingSource: working,
      resolveMatte: adaptResolveMatteForRunner(), runSource,
    });
    const execution = await render();
    expect(wire).toHaveBeenCalledTimes(1);
    expect(experiment).toHaveBeenCalledTimes(1);
    const req = wire.mock.calls[0]![0];
    if (req.kind !== 'donor') throw new Error('Expected a donor request.');
    const { donorExclusion8Base64, ...legacy } = req;
    expect(parseGeneralImageLayerSourceRequest(legacy)).toEqual(legacy);
    expect(parseGeneralImageLayerSourceRequest({ ...legacy, donorExclusion8Base64: 'AA==' })).toBeNull();
    expect(parseGeneralImageLayerSourceRequest(req)).toEqual(req);
    expect(Buffer.from(donorExclusion8Base64!, 'base64')).toEqual(Buffer.from(
      Uint8Array.from({ length: size.width * size.height }, (_, i) =>
        inside(i % size.width, Math.floor(i / size.width), other) || inside(i % size.width, Math.floor(i / size.width), neighbor) ? 255 : 0)));
    const packed = experiment.mock.calls[0]![0].assets;
    expect(packed.map(a => a.role)).toEqual(['source', 'mask']);
    expect(decodeGeneralImagePixels(packed[1]!)!.slice(4 * (other.y * size.width + other.x), 4 * (other.y * size.width + other.x) + 4))
      .toEqual(Uint8Array.of(255, 0, 0, 0));
    const keep = issueLayerProgramFrameKeep({
      binding: { documentId: 'donor-read-exclusion', revision: 1, generation: 1 },
      execution, sourcePixels: source, nativeSize,
    })!;
    const kept = renderRetainedOperationRaster(native, keep.frameKeep.operationRaster!);
    const verify = (before: Raster, after: Raster, scale: number) => {
      let outsideChanges = 0;
      let cloned = 0;
      for (let i = 0; i < before.width * before.height; i++) {
        const x = Math.floor((i % before.width) / scale), y = Math.floor(Math.floor(i / before.width) / scale);
        const o = i * 4;
        if (inside(x, y, target)) cloned += Number(after.data[o + 2]! > 200);
        else outsideChanges += Number(!before.data.subarray(o, o + 4).every((v, k) => v === after.data[o + k]));
      }
      expect(outsideChanges).toBe(0);
      expect(cloned).toBe(0);
      expect(after.data[((target.y + 8) * scale * before.width + (target.x + 8) * scale) * 4]).toBeGreaterThan(100);
    };
    verify(working, execution.raster, 1);
    verify(native, kept, 2);

    await render();
    expect(wire).toHaveBeenCalledTimes(1);
    const lateMark = { x: 182, y: 4, width: 4, height: 4 };
    register('late-mark', 'mark', lateMark);
    await render();
    expect(wire).toHaveBeenCalledTimes(2);
    const updated = wire.mock.calls[1]![0];
    if (updated.kind !== 'donor') throw new Error('Expected a donor request.');
    expect(Buffer.from(updated.donorExclusion8Base64!, 'base64')[lateMark.y * size.width + lateMark.x]).toBe(255);
  });

  it.each([false, true])('runs the real causal donor in removal competition when the exterior repeats=%s', async periodic => {
    const width = 160, height = 96;
    const roi = { x: 0, y: 0, width, height };
    const alpha = new Uint8Array(width * height);
    const band = new Uint8Array(width * height).fill(255);
    const data = new Uint8Array(width * height * 4);
    let seed = 42;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        for (let channel = 0; channel < 3; channel += 1) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          data[offset + channel] = periodic ? (y % 10 < 4 ? 80 : 160) : seed >>> 24;
        }
        data[offset + 3] = 255;
        if (y >= 16 && y < 80 && x >= 24 && x < 136) {
          data.set([224, 42, 35], offset);
          alpha[offset / 4] = 255;
          band[offset / 4] = 0;
        }
      }
    }
    const source: GeneralImageAsset = { id: 'source', name: 'Marked texture', role: 'source',
      ...encodeGeneralImagePixels(width, height, data)! };
    const runner = createRealPythonRunner();
    const originalExperiment = runner.experiment.bind(runner);
    const reports: GeneralImageExperimentOutcome[] = [];
    const { worker } = await startLoopbackWorker({
      runner: { ...runner, async experiment(request, signal) {
        const result = await originalExperiment(request, signal);
        reports.push(result);
        return result;
      } },
      propose: async () => { throw new Error('Removal competition is local.'); },
    });
    const signal = new AbortController().signal;
    const runSource = createGeneralImageProgramWorkerSources(worker, {
      source, workingBytes: data, nativeSize: { width, height }, assets: [], layerSources: ['donor'], sceneModel: null,
      taskId: 'wide-texture', signal, dispatchGenerativeSource: async () => { throw new Error('Removal competition is local.'); },
    });
    const layer = { id: 'remove-mark', kind: 'patch', where: { part: 'mark' },
      source: { fill: 'match-ring' }, detail: 'none' } as const;
    const result = await runLayerCompetition({
      layer, intent: 'Remove the mark.', baseRaster: { width, height, data },
      matte: { roi, alpha, band, reliable: true },
      proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: true, markRemovalAvailable: false }),
      runSource, sharePreviews: false, signal,
    });

    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ kind: 'candidate', report: {
      measurements: { donorPeriodic: 1, donorPhaseChecked: Number(periodic), donorApplied: Number(periodic), donorVerified: Number(periodic) },
    } });
    if (!periodic) {
      expect(reports[0]).toMatchObject({ pixels: { width, height, rgbaBase64: source.rgbaBase64 } });
      expect(result?.refused).toEqual([expect.objectContaining({ sourceKind: 'inpaint:donor' })]);
      expect(result?.winner.proposal.sourceKind).toBe('fill:match-ring');
      return;
    }

    const donor = result?.candidates.find(candidate => candidate.proposal.sourceKind === 'inpaint:donor');
    if (!donor) throw new Error('Expected the verified donor to compete.');
    for (let offset = 0; offset < data.length; offset += 1) {
      if (offset % 4 === 3 || !alpha[Math.floor(offset / 4)]) expect(donor.raster.data[offset]).toBe(data[offset]);
    }
    const native = { width: 321, height: 193, data: new Uint8Array(321 * 193 * 4) };
    const permission = new Uint8Array(native.width * native.height);
    const protectedColumn = 51;
    for (let y = 0; y < native.height; y += 1) {
      for (let x = 0; x < native.width; x += 1) {
        const input = Math.floor((y + 0.5) * height / native.height) * width + Math.floor((x + 0.5) * width / native.width);
        const index = y * native.width + x;
        native.data.set(data.subarray(input * 4, input * 4 + 4), index * 4);
        if (x !== protectedColumn) permission[index] = alpha[input]!;
      }
    }
    const kept = applyRetainedMaskedPatch(native, {
      sourceSize: { width, height }, roi, patch: donor.crop, workingSource: { width, height, data },
      mask: donor.alpha, band, detail: 'none', featherPx: 0, nativeReplay: donor.nativeReplay,
    }, permission);
    let nativeChanges = 0;
    let outsideChanges = 0;
    for (let offset = 0; offset < kept.data.length; offset += 1) {
      if (kept.data[offset] === native.data[offset]) continue;
      nativeChanges++;
      if (offset % 4 === 3 || !permission[Math.floor(offset / 4)]) outsideChanges++;
    }
    expect(nativeChanges).toBeGreaterThan(0);
    expect(outsideChanges).toBe(0);
  });

  it('carries a packed periodic phase refusal over the existing layer-source response', async () => {
    const width = 161, height = 111;
    const data = new Uint8Array(width * height * 4);
    const mask = new Uint8Array(width * height);
    const stripe = [156, 149, 138, 67, 63, 69, 138, 150, 153, 155];
    const columns = [12, 22, -34, 22, -2, 1, 9, -15, 34, -32, -16, -8, 5, -6, -26, -32, -35, -32, -25, 35,
      -22, 11, 18, -19, -15, -5, -17, 34, -23, 28, 21, 24, -27];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const pixel = y * width + x, segment = Math.floor(x / 5), fraction = (x % 5) / 5;
        const tone = stripe[y % stripe.length]!
          + Math.round(columns[segment]! * (1 - fraction) + (columns[segment + 1] ?? columns[segment]!) * fraction);
        const marked = y >= 22 && y < 89 && x >= 24 && x < 137;
        const fastener = y >= 16 && y < 22 && x >= 74 && x < 79;
        mask[pixel] = marked ? 255 : 0;
        data.set(marked ? [20, 180, 90, 255] : fastener ? [235, 212, 54, 255] : [tone, tone, tone, 255], pixel * 4);
      }
    }
    const runner = createRealPythonRunner();
    const experiment = vi.spyOn(runner, 'experiment');
    const { worker } = await startLoopbackWorker({
      runner,
      propose: async () => { throw new Error('Donor verification is local.'); },
    });
    const source = encodeGeneralImagePixels(width, height, data)!;
    const reply = await worker.runLayerSource!({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'phase-conflict', kind: 'donor', fullPhoto: source,
      roi: { x: 0, y: 0, width, height }, alpha8Base64: bytesToBase64(mask), requireVerified: true,
    }, new AbortController().signal);
    expect(experiment).toHaveBeenCalledTimes(1);
    expect(await experiment.mock.results[0]!.value).toMatchObject({
      kind: 'candidate', pixels: source, report: { measurements: {
        donorPeriodic: 1, donorPhaseChecked: 1, donorApplied: 0, donorVerified: 0,
      } },
    });
    expect(reply).toEqual({ kind: 'refused', sourceKind: 'inpaint:donor', reason: GENERAL_IMAGE_DONOR_PHASE_REFUSAL });
  });

  it.each([
    { reframed: false, named: false },
    { reframed: true, named: false },
    { reframed: false, named: true },
    { reframed: true, named: true },
  ])('preserves outside pixels during recolour (reframed=$reframed, named=$named)', async ({ reframed, named }) => {
    const source = makeStudioProductPhoto(128, 128);
    const outputEdge = reframed ? 384 : 128;
    const patch = {
      id: 'l-recolor', kind: 'patch' as const, where: { pick: 1 }, detail: 'none' as const,
      source: { op: 'recolor-surface' as const, params: { left: 2187, top: 1562, right: 7812, bottom: 8437, red: 28, green: 52, blue: 96 } },
    };
    const runner = createRealPythonRunner({ qualified: true });
    const experiment = vi.spyOn(runner, 'experiment');
    const { worker } = await startLoopbackWorker({
      runner,
      propose: async req => {
        const labels = req.layerProgram?.review?.candidateLabels;
        if (labels) return generalImageTestTurn(req, {
          kind: 'layer-program-rank',
          decision: { winner: labels[0]!, ranking: labels, reason: 'Closest navy colour.', defectBox: null },
        });
        if (req.layerProgram?.mode === 'review') {
          return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Clean navy recolour.' });
        }
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'i-1', say: 'Recolour the tan cabinet to deep navy.', layerId: 'l-recolor' }],
          queries: [],
          pre: reframed ? [] : [patch],
          reframe: reframed ? { kind: 'frame', width: outputEdge, height: outputEdge, square: true, margin: 0, marginPixels: null, padding: 'auto' } : null,
          post: reframed ? [patch] : [],
          summary: 'Recolour cabinet to navy.',
        });
      },
    });

    const prodMask = new Uint8Array(128 * 128);
    for (let y = 20; y < 108; y += 1) for (let x = 28; x < 100; x += 1) prodMask[y * 128 + x] = 255;
    const userMask = new Uint8Array(128 * 128 * 4);
    for (let y = 0; y < 128; y += 1) userMask.fill(255, y * 128 * 4, (y * 128 + 72) * 4);

    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width: 128, height: 128 },
            working: { width: 128, height: 128 },
            backdrop: 'plain',
            subject: { x: 28, y: 20, width: 72, height: 88 },
            tilt: null,
            corners: [],
            logoReference: false,
            upscale: false,
            localSkills: 'evaluation',
            localSkillSegmentation: true,
            parts: [{ pick: 1, id: 'product', kind: 'product', label: 'Cabinet', box: { left: 2187, top: 1562, right: 7812, bottom: 8437 }, reliable: true }],
          },
          atlas: {
            workingSize: { width: 128, height: 128 },
            nativeSize: { width: 128, height: 128 },
            getMask: () => prodMask,
            isReliable: () => true,
            listPicks: () => [1],
            listParts: () => ['product'],
          },
        }),
      },
    });

    await controller.start({
      goal: named ? 'Recolour the tan cabinet to navy blue.' : 'Recolour the tan cabinet to the reference swatch.',
      assets: [source, ...(reframed ? [{
        id: 'mask', name: 'Left side', role: 'mask' as const, ...encodeGeneralImagePixels(128, 128, userMask)!,
      }] : [])],
      areaOrigin: 'person',
      binding: { documentId: 'doc-recolor', revision: 1, generation: 1 },
      sourceKey: 'k-recolor',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });

    const snap = controller.getSnapshot();
    expect(snap.phase, snap.error ?? snap.summary).toBe('ready');
    expect(snap.candidates[0]!.pixels).toMatchObject({ width: outputEdge, height: outputEdge });
    if (named) {
      expect(experiment).not.toHaveBeenCalled();
    } else {
      expect(experiment.mock.calls.length).toBeGreaterThan(reframed ? 1 : 0);
      expect(experiment.mock.calls.length).toBeLessThanOrEqual(5);
      for (const [request] of experiment.mock.calls) {
        expect(request.program).toContain('recolor_to_target');
        if (reframed) {
          const crop = request.assets.find(asset => asset.role === 'source');
          expect(crop?.height).toBeGreaterThan(source.height);
        }
      }
    }
    const out = decodeGeneralImagePixels(snap.candidates[0]!.pixels)!;
    // Center of cabinet moved from tan (187,153,105) to navy (blue > red + 30).
    const centerOff = (outputEdge / 2 * outputEdge + outputEdge / 2) * 4;
    expect(out[centerOff + 2]!).toBeGreaterThan(out[centerOff]! + 30);
    // Backdrop outside product mask stayed exact white (252,252,252,255).
    expect(Array.from(out.slice(0, 4))).toEqual([252, 252, 252, 255]);
    if (reframed) {
      const unselected = out.subarray(4 * (192 * outputEdge + 270));
      expect(unselected[0]!).toBeGreaterThan(unselected[2]! + 30);
    }
    controller.dispose();
  });

  it('converts an unavailable/refused Source into a refused Attempt and routes repair around it instead of failing the task', async () => {
    const source = makeStudioProductPhoto(128, 128);
    // Put a textured multi-color sticker on the cabinet so remove-mark without LaMa cannot flat-fill or unmix it.
    const raw = decodeGeneralImagePixels(source)!;
    for (let y = 40; y < 60; y += 1) {
      for (let x = 44; x < 64; x += 1) {
        const o = (y * 128 + x) * 4;
        raw[o] = ((x + y) % 2) ? 230 : 35;
        raw[o + 1] = 20;
        raw[o + 2] = 210;
      }
    }
    const markedAsset: GeneralImageAsset = { ...source, ...encodeGeneralImagePixels(128, 128, raw)! };

    let repairSeenRefusedRungs: readonly string[] = [];
    const { worker } = await startLoopbackWorker({
      // Runner is NOT qualified -> /v1/layer-source returns { kind: 'refused' } if called; test also exercises unavailable source in flow.
      runner: createRealPythonRunner({ qualified: false }),
      propose: async req => {
        if (req.layerProgram?.mode === 'review') {
          return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
        }
        if (req.layerProgram?.mode === 'repair') {
          repairSeenRefusedRungs = req.layerProgram.refusedRungs;
          return generalImageTestTurn(req, {
            kind: 'layer-program-repair',
            targetLayerId: 'l-mark',
            queries: [],
            replacementLayers: [{ id: 'l-mark', kind: 'patch', where: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
            reframe: null,
            summary: 'Fell back to match-ring after worker source refusal.',
          });
        }
        const plan: GeneralImageProposal = {
          kind: 'layer-program-plan',
          intent: [{ id: 'i-1', say: 'Remove the sticker.', layerId: 'l-mark' }],
          queries: [],
          pre: [{ id: 'l-mark', kind: 'patch', where: { pick: 1 }, source: { inpaint: 'lama' }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Try LaMa.',
        };
        return generalImageTestTurn(req, plan);
      },
    });

    const stickerMask = new Uint8Array(128 * 128);
    for (let y = 40; y < 60; y += 1) for (let x = 44; x < 64; x += 1) stickerMask[y * 128 + x] = 255;

    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        // Deliberately supply a scene claiming inpaintLamaAvailable so the model proposes lama,
        // proving that when the real runtime lacks LaMa it becomes a refused Attempt (NEVER `failed`)!
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width: 128, height: 128 },
            working: { width: 128, height: 128 },
            backdrop: 'plain',
            subject: { x: 28, y: 20, width: 72, height: 88 },
            tilt: null,
            corners: [],
            logoReference: false,
            upscale: false,
            inpaintDonorAvailable: true,
            inpaintLamaAvailable: true,
            parts: [{ pick: 1, id: 'sticker', kind: 'mark', label: 'Sticker', box: { left: 3437, top: 3125, right: 5000, bottom: 4687 }, reliable: true }],
          },
          atlas: {
            workingSize: { width: 128, height: 128 },
            nativeSize: { width: 128, height: 128 },
            getMask: () => stickerMask,
            isReliable: () => true,
            listPicks: () => [1],
            listParts: () => ['sticker'],
          },
        }),
      },
    });

    await controller.start({
      goal: 'Remove the sticker.',
      assets: [markedAsset],
      binding: { documentId: 'doc-refuse', revision: 1, generation: 1 },
      sourceKey: 'k-refuse',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });

    const snap = controller.getSnapshot();
    // Must NEVER abort as `failed` — repair routed around the unavailable `inpaint:lama` Source cleanly!
    expect(snap.phase).toBe('ready');
    expect(snap.layerProgram?.attempts.some(att => att.sourceKind === 'source:inpaint:lama' && att.outcome === 'refused')).toBe(true);
    // Either host-step routed to donor (0 extra repair calls) or model repair saw `source:inpaint:lama` refused.
    expect(
      snap.layerProgram?.attempts.some(att => att.rung === 'host:retry-source:inpaint:donor' && att.outcome === 'applied')
      || repairSeenRefusedRungs.includes('source:inpaint:lama'),
    ).toBe(true);
    controller.dispose();
  });

  it('returns the measured absence of a mark as a refusal without a source draft', async () => {
    const width = 128, height = 128;
    const rgba = new Uint8Array(width * height * 4).fill(255);
    const mask = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const shade = 110 + Math.floor(y / 12);
        rgba.set([shade, shade, shade, 255], i * 4);
        if (x >= 40 && x < 88 && y >= 40 && y < 88) mask[i] = 255;
      }
    }
    const result = await executeWorkerLayerSource({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'unmarked-surface',
      kind: 'remove-mark',
      crop: encodeGeneralImagePixels(width, height, rgba)!,
      alpha8Base64: Buffer.from(mask).toString('base64'),
      inpaintQualified: true,
      ventGuard: false,
    }, createRealPythonRunner(), AbortSignal.timeout(10_000));
    expect(result).toEqual({
      kind: 'refused', sourceKind: 'op:remove-mark', reason: 'No mark found to remove.',
    });
  });

  it('removes a faint mark beside matching print without writing through the native scope edge', async () => {
    function raster(width: number, height: number) {
      const data = new Uint8Array(width * height * 4);
      const mask = new Uint8Array(width * height);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const sx = Math.floor((x + 0.5) * 100 / width);
          const sy = Math.floor((y + 0.5) * 100 / height);
          const index = y * width + x;
          const inside = sx >= 33 && sx < 66 && sy >= 33 && sy < 66;
          const ink = inside && sx >= 61 && sy < 62;
          const print = sx >= 66 && sx < 84 && sy >= 33 && sy < 35;
          const shade = ink || print ? 146 : 160;
          data.set([shade, shade, shade, 255], index * 4);
          mask[index] = inside ? 255 : 0;
        }
      }
      return { width, height, data, mask };
    }

    const preview = raster(100, 100);
    const native = raster(201, 203);
    const removal = await executeWorkerLayerSource({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'faint-mark-beside-print',
      kind: 'remove-mark',
      crop: encodeGeneralImagePixels(preview.width, preview.height, preview.data)!,
      alpha8Base64: Buffer.from(preview.mask).toString('base64'),
      inpaintQualified: false,
      ventGuard: false,
    }, createRealPythonRunner(), AbortSignal.timeout(10_000));
    expect(removal.kind).toBe('pixels');
    if (removal.kind !== 'pixels') throw new Error(removal.reason);
    expect(removal.measurements.removalMethod).toBe(1);
    const draft = decodeGeneralImagePixels(removal.pixels)!;
    const kept = applyRetainedMaskedPatch(native, {
      sourceSize: preview,
      patch: { width: preview.width, height: preview.height, data: draft },
      mask: preview.mask,
      detail: 'none',
      featherPx: 0,
      preserveCoverage: true,
    }, native.mask);
    for (const [before, after] of [[preview, draft], [native, kept.data]] as const) {
      expect(after.some((value, index) => value !== before.data[index])).toBe(true);
      expect(after.some((value, index) => value !== before.data[index]
        && (!before.mask[index >>> 2] || index % 4 === 3))).toBe(false);
    }
  });

  it('executes real measuredMarkRemoval.py (op:remove-mark) and ground-composite (op:ground-composite) via /v1/layer-source', async () => {
    const source = makeStudioProductPhoto(128, 128);
    // Stamp a small dark sticker onto the white studio margin (clean fill) and test op:remove-mark through the real worker.
    const raw = decodeGeneralImagePixels(source)!;
    for (let y = 10; y < 22; y += 1) {
      for (let x = 104; x < 116; x += 1) {
        const o = (y * 128 + x) * 4;
        raw[o] = 200; raw[o + 1] = 25; raw[o + 2] = 25;
      }
    }
    const markedAsset: GeneralImageAsset = { ...source, ...encodeGeneralImagePixels(128, 128, raw)! };
    const { worker } = await startLoopbackWorker({
      runner: createRealPythonRunner({ qualified: true }),
      propose: async req => {
        if (req.layerProgram?.mode === 'review') {
          return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
        }
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [
            { id: 'i-mark', say: 'Remove the red sticker.', layerId: 'l-mark' },
            { id: 'i-ground', say: 'Ground the cabinet on the floor.', layerId: 'l-ground' },
          ],
          queries: [],
          pre: [
            {
              id: 'l-mark',
              kind: 'patch',
              where: { pick: 2 },
              source: { op: 'remove-mark', params: { left: 8125, top: 781, right: 9062, bottom: 1718 } },
              detail: 'none',
            },
            {
              id: 'l-ground',
              kind: 'patch',
              where: { union: [{ pick: 1 }, { pick: 3 }] },
              source: {
                op: 'ground-composite',
                params: {
                  left: 2187, top: 1562, right: 7812, bottom: 8437,
                  floorLeft: 0, floorTop: 8437, floorRight: 10000, floorBottom: 10000,
                },
              },
              detail: 'none',
            },
          ],
          reframe: null,
          post: [],
          summary: 'Remove sticker and ground cabinet.',
        });
      },
    });

    const prodMask = new Uint8Array(128 * 128);
    for (let y = 20; y < 108; y += 1) for (let x = 28; x < 100; x += 1) prodMask[y * 128 + x] = 255;
    const markMask = new Uint8Array(128 * 128);
    for (let y = 10; y < 22; y += 1) for (let x = 104; x < 116; x += 1) markMask[y * 128 + x] = 255;
    const floorMask = new Uint8Array(128 * 128);
    for (let y = 108; y < 128; y += 1) for (let x = 0; x < 128; x += 1) floorMask[y * 128 + x] = 255;

    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width: 128, height: 128 },
            working: { width: 128, height: 128 },
            backdrop: 'plain',
            subject: { x: 28, y: 20, width: 72, height: 88 },
            tilt: null,
            corners: [],
            logoReference: false,
            upscale: false,
            markRemoval: true,
            localSkills: 'evaluation',
            localSkillSegmentation: true,
            parts: [
              { pick: 1, id: 'product', kind: 'product', label: 'Cabinet', box: { left: 2187, top: 1562, right: 7812, bottom: 8437 }, reliable: true },
              { pick: 2, id: 'mark', kind: 'mark', label: 'Sticker', box: { left: 8125, top: 781, right: 9062, bottom: 1718 }, reliable: true },
              { pick: 3, id: 'floor', kind: 'floor', label: 'Floor', box: { left: 0, top: 8437, right: 10000, bottom: 10000 }, reliable: true },
            ],
          },
          atlas: {
            workingSize: { width: 128, height: 128 },
            nativeSize: { width: 128, height: 128 },
            getMask: ref => {
              if (('pick' in ref && ref.pick === 2) || ('part' in ref && ref.part === 'mark')) return markMask;
              if (('pick' in ref && ref.pick === 3) || ('part' in ref && ref.part === 'floor')) return floorMask;
              return prodMask;
            },
            isReliable: () => true,
            listPicks: () => [1, 2, 3],
            listParts: () => ['product', 'mark', 'floor'],
          },
        }),
      },
    });

    await controller.start({
      goal: 'Remove the red sticker and ground the cabinet onto the floor.',
      assets: [markedAsset],
      binding: { documentId: 'doc-mark-ground', revision: 1, generation: 1 },
      sourceKey: 'k-mg',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });

    const snap = controller.getSnapshot();
    expect(snap.phase).toBe('ready');
    const out = decodeGeneralImagePixels(snap.candidates[0]!.pixels)!;
    // Red sticker at (110, 16) was cleaned to white backdrop (252,252,252).
    const stickerOff = (16 * 128 + 110) * 4;
    expect(out[stickerOff]!).toBeGreaterThan(240);
    expect(out[stickerOff + 1]!).toBeGreaterThan(240);
    expect(out[stickerOff + 2]!).toBeGreaterThan(240);
    // Floor beneath cabinet (y=110, x=64) received subtle contact darkening (< 252).
    const floorShadowOff = (110 * 128 + 64) * 4;
    expect(out[floorShadowOff]!).toBeLessThan(252);
    // Top-left studio corner outside all mattes stayed byte-identical.
    expect(Array.from(out.slice(0, 4))).toEqual([252, 252, 252, 255]);
    controller.dispose();
  });

  it('delivers forged product tone through the real scene, worker, diff, and retained-adjustment Keep paths', async () => {
    const fixture = makeStudioProductPhoto(128, 128);
    const forged = forge({ width: 128, height: 128, data: decodeGeneralImagePixels(fixture)! }, {
      id: 'known-answer-tone',
      photoPath: 'procedural-studio-product',
      family: 'masked-tone',
      params: { exposureMilliEv: -650 },
      seed: 42,
    });
    const source = { ...fixture, ...encodeGeneralImagePixels(128, 128, forged.source.data)! };
    const { worker } = await startLoopbackWorker({
      runner: createRealPythonRunner(),
      propose: async request => {
        const context = request.layerProgram;
        if (context?.mode === 'review') return generalImageTestTurn(request, {
          kind: 'layer-program-review', findings: [], summary: 'The target is brighter.',
        });
        const layer = {
          id: 'product-tone',
          kind: 'adjust' as const,
          where: { part: 'product' },
          node: { type: 'exposure' as const, params: { exposure: context?.mode === 'diff' ? 0.65 : 0.4 } },
        };
        const intent = [{ id: 'tone', layerId: layer.id, say: forged.request }];
        if (context?.mode === 'diff') {
          expect(context.currentProgram?.pre.map(item => item.id)).toEqual([layer.id]);
          return generalImageTestTurn(request, {
            kind: 'layer-program-diff', intent, queries: [], removeLayerIds: [], upsertPre: [layer],
            reframe: null, keepReframe: true, upsertPost: [], summary: 'Corrected product exposure.',
          });
        }
        expect(context?.scene.parts.some(part => part.id === 'product')).toBe(true);
        return generalImageTestTurn(request, {
          kind: 'layer-program-plan', intent, queries: [], pre: [layer], reframe: null, post: [], summary: 'Lift product exposure.',
        });
      },
    });
    const publish = vi.fn<GeneralImageCanvasPort['publish']>(async ({ binding, form }) => ({
      status: 'published', binding, form, historyEntryId: 'kept-tone', layerId: 'adjustment', sourceKey: null,
    }));
    const controller = createGeneralImageTaskController(worker, { capture: async () => null, publish });
    try {
      await controller.start({
        goal: forged.request, assets: [source], binding: { documentId: 'forged-tone', revision: 1, generation: 1 },
        sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 600_000, sourceKey: null,
      });
      const first = controller.getSnapshot();
      expect(first.selectedCandidateId).not.toBeNull();
      await controller.correct('Use the target exposure from the measurement.');
      const refined = controller.getSnapshot();
      expect(refined.layerProgram).toMatchObject({ programId: first.layerProgram?.programId, steerEpoch: 1 });
      const selected = refined.candidates.find(candidate => candidate.id === refined.selectedCandidateId);
      expect(selected?.id).not.toBe(first.selectedCandidateId);
      const output = decodeGeneralImagePixels(selected!.pixels)!;
      const center = 4 * (64 * 128 + 64);
      for (let channel = 0; channel < 3; channel++) {
        expect(Math.abs(output[center + channel]! - forged.truth.data[center + channel]!)).toBeLessThanOrEqual(2);
      }
      expect(output.subarray(0, 4)).toEqual(forged.source.data.subarray(0, 4));
      expect(publish).not.toHaveBeenCalled();
      expect((await controller.keep('human')).status).toBe('published');
      expect(publish).toHaveBeenCalledOnce();
      expect(publish.mock.calls[0]?.[0].frameKeep?.operationRaster?.adjustments).toHaveLength(1);
    } finally {
      controller.dispose();
    }
  });

  it('advertises and dispatches inpaint:lama over /v1/layer-source only when inpaintRegion is qualified', async () => {
    const source = makeStudioProductPhoto(64, 64);
    const runner = createRealPythonRunner({ qualified: true, includeLama: true });
    // Wrap experiment so we verify the real worker builds the `inpaint_local_region` program and dispatches it.
    let sawLamaCall = false;
    const wrappedRunner: GeneralImageComputeRunner = {
      available: runner.available,
      qualifiedPythonTools: runner.qualifiedPythonTools,
      cancel: runner.cancel,
      async experiment(req, signal) {
        if (req.program.includes('inpaint_local_region')) {
          sawLamaCall = true;
          // Execute a real Python patch inside the same harness providing `inpaint_local_region`.
          const withLama: GeneralImageExperimentRequest = {
            ...req,
            program: [
              'def inpaint_local_region(src, mask):',
              '    out = src.copy()',
              '    out[mask, :3] = [252, 252, 252]',
              '    return {"pixels": out, "measurements": {"lamaApplied": 1}}',
              req.program,
            ].join('\n'),
          };
          return runner.experiment(withLama, signal);
        }
        return runner.experiment(req, signal);
      },
    };
    const { worker } = await startLoopbackWorker({
      runner: wrappedRunner,
      propose: async req => {
        if (req.layerProgram?.mode === 'review') {
          return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
        }
        expect(req.layerProgram?.scene.inpaintLamaAvailable).toBe(true);
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'i-lama', say: 'Inpaint mark with LaMa.', layerId: 'l-lama' }],
          queries: [],
          pre: [{ id: 'l-lama', kind: 'patch', where: { pick: 1 }, source: { inpaint: 'lama' }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Inpaint with LaMa.',
        });
      },
    });

    const st = await worker.status(new AbortController().signal);
    expect(st.layerSources).toEqual(['recolor-surface', 'remove-mark', 'donor', 'lama', 'ground-composite']);

    const markMask = new Uint8Array(64 * 64);
    for (let y = 24; y < 36; y += 1) for (let x = 24; x < 36; x += 1) markMask[y * 64 + x] = 255;

    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width: 64, height: 64 },
            working: { width: 64, height: 64 },
            backdrop: 'plain',
            subject: null,
            tilt: null,
            corners: [],
            logoReference: false,
            upscale: false,
            inpaintLamaAvailable: true,
            parts: [{ pick: 1, id: 'mark', kind: 'mark', label: 'Mark', box: { left: 3750, top: 3750, right: 5625, bottom: 5625 }, reliable: true }],
          },
          atlas: {
            workingSize: { width: 64, height: 64 },
            nativeSize: { width: 64, height: 64 },
            getMask: () => markMask,
            isReliable: () => true,
            listPicks: () => [1],
            listParts: () => ['mark'],
          },
        }),
      },
    });

    await controller.start({
      goal: 'Inpaint the mark with LaMa.',
      assets: [source],
      binding: { documentId: 'doc-lama', revision: 1, generation: 1 },
      sourceKey: 'k-lama',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });

    expect(sawLamaCall).toBe(true);
    expect(controller.getSnapshot().phase).toBe('ready');
    const out = decodeGeneralImagePixels(controller.getSnapshot().candidates[0]!.pixels)!;
    const innerOff = (30 * 64 + 30) * 4;
    expect(Array.from(out.slice(innerOff, innerOff + 3))).toEqual([252, 252, 252]);
    controller.dispose();
  });

  it('keeps the physical winner after a real-worker comparison flips and attaches a concrete look fix', async () => {
    // Subtle surface grain keeps donor's micro-texture above flat match-ring's zero speckle so both finalists reach swapped review.
    const { asset, cleanData, markBox } = makePeriodicStripedPhoto(140, 140, 4);
    const rankingRequests: GeneralImageModelRequest[] = [];
    let preferPlannedSource = false;
    const { worker } = await startLoopbackWorker({
      runner: createRealPythonRunner({ qualified: true, includeLama: false }),
      propose: async req => {
        const labels = req.layerProgram?.review?.candidateLabels;
        if (labels) {
          rankingRequests.push(req);
          const planned = req.layerProgram?.review?.instructions.match(/^- ([AB]) \(fill:match-ring,/m)?.[1];
          const winner = preferPlannedSource ? labels.find(label => label === planned)! : 'B';
          const proposal = validateGeneralImageModelProposal({ proposal: {
            kind: 'layer-program-rank',
            decision: { winner, ranking: [winner, ...labels.filter(label => label !== winner)], reason: 'Choose this variant.', defectBox: null },
          } }, req);
          return generalImageTestTurn(req, proposal);
        }
        if (req.layerProgram?.mode === 'review') {
          // Return an advisory 'look' doubt with a localized box to verify concrete fix attachment.
          return generalImageTestTurn(req, {
            kind: 'layer-program-review',
            findings: [{
              layerId: 'l-mark',
              primitive: 'seam',
              about: 'what',
              result: 'unclear',
              box: { left: 3800, top: 3400, right: 5500, bottom: 5100 },
              preExisting: false,
              matchesControl: false,
              note: 'Faint edge seam around the removed mark.',
            }],
            summary: 'Check the removed mark edge.',
          });
        }
        // Plan proposes flat match-ring baseline; per-layer competition must run real worker donorInpaint.py alongside it and pick donor!
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'i-1', say: 'Remove the red mark from the louvers.', layerId: 'l-mark' }],
          queries: [],
          pre: [{ id: 'l-mark', kind: 'patch', where: { part: 'mark' }, source: { fill: 'match-ring' }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Remove red mark.',
        });
      },
    });

    const markMask = new Uint8Array(140 * 140);
    for (let y = markBox.y; y < markBox.y + markBox.height; y += 1) {
      for (let x = markBox.x; x < markBox.x + markBox.width; x += 1) {
        markMask[y * 140 + x] = 255;
      }
    }
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width: 140, height: 140 },
            working: { width: 140, height: 140 },
            backdrop: 'uncertain',
            subject: null,
            tilt: null,
            corners: [],
            logoReference: false,
            upscale: false,
            markRemoval: true,
            inpaintDonorAvailable: true,
            parts: [{ pick: 1, id: 'mark', kind: 'mark', label: 'Red mark', box: { left: 3857, top: 3428, right: 5428, bottom: 5000 }, reliable: true }],
          },
          atlas: {
            workingSize: { width: 140, height: 140 },
            nativeSize: { width: 140, height: 140 },
            getMask: () => markMask,
            isReliable: () => true,
            listPicks: () => [1],
            listParts: () => ['mark'],
          },
        }),
      },
    });

    const task = {
      goal: 'Remove the red mark from the louvered panel.',
      assets: [asset],
      binding: { documentId: 'doc-compete-real', revision: 1, generation: 1 },
      sourceKey: 'k-compete-real',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    };
    await controller.start(task);

    const snap = controller.getSnapshot();
    expect(rankingRequests).toHaveLength(2);
    const rankRequest = rankingRequests[0]!;
    const rankContract = prepareGeneralImageModelContract(rankRequest);
    expect(rankRequest.shareEvidence).toBe(true);
    expect(rankRequest.previews.map(preview => preview.assetId)).toEqual([CANDIDATE_CONTACT_SHEET_ID]);
    expect(parseGeneralImageModelRequest({ ...rankRequest, shareEvidence: false })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...rankRequest, previews: [...rankRequest.previews, ...rankRequest.previews] })).toBeNull();
    expect(rankContract.previews).toHaveLength(1);
    expect(rankContract.instructions).toContain('Compare A (left finalist) and B (right finalist)');
    const finalistOrder = (request: GeneralImageModelRequest) => request.layerProgram?.review?.instructions
      .split('\n').filter(line => /^- [AB] \(/.test(line)).map(line => line.slice(4));
    expect(finalistOrder(rankingRequests[1]!)).toEqual(finalistOrder(rankRequest)?.reverse());
    // Competition promoted real worker donorInpaint.py over the planned fill:match-ring baseline!
    const wonLayer = snap.layerProgram?.pre[0];
    expect(wonLayer?.kind === 'patch' && wonLayer.source).toEqual({ inpaint: 'donor' });
    // Advisory `'look'` verdict MUST carry a concrete, person-choosable touch-up fix!
    expect(snap.layerProgramVerdict?.state).toBe('look');
    const lookDoubt = snap.layerProgramVerdict?.doubts[0];
    expect(lookDoubt?.suggestedFix).toBeDefined();
    expect(lookDoubt?.suggestedFix?.action).toBe('touch-up-over');
    expect(lookDoubt?.suggestedFix?.onDevice).toBe(true);
    expect(lookDoubt?.suggestedFix?.box).toEqual({ left: 3800, top: 3400, right: 5500, bottom: 5100 });

    const out = decodeGeneralImagePixels(snap.candidates[0]!.pixels)!;
    const orig = decodeGeneralImagePixels(asset)!;
    let maxOutside = 0;
    let insideErr = 0;
    let insideN = 0;
    for (let i = 0; i < markMask.length; i += 1) {
      const o = i * 4;
      if (markMask[i] === 0) {
        for (let ch = 0; ch < 4; ch += 1) {
          maxOutside = Math.max(maxOutside, Math.abs(out[o + ch]! - orig[o + ch]!));
        }
      } else {
        insideErr += Math.abs(out[o]! - cleanData[o]!) + Math.abs(out[o + 1]! - cleanData[o + 1]!) + Math.abs(out[o + 2]! - cleanData[o + 2]!);
        insideN += 1;
      }
    }
    expect(maxOutside).toBe(0);
    // Real full-photo donorInpaint.py recovered periodic stripes far better than flat fill:match-ring!
    expect(insideErr / (insideN * 3)).toBeLessThan(6);

    preferPlannedSource = true;
    await controller.start({ ...task, sourceKey: 'k-compete-ranked-baseline' });
    expect(rankingRequests).toHaveLength(4);
    const rankedLayer = controller.getSnapshot().layerProgram?.pre[0];
    expect(rankedLayer?.kind === 'patch' && rankedLayer.source).toEqual({ fill: 'match-ring' });
    controller.dispose();
  });
});
