import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { execFile } from 'node:child_process';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { createServer } from 'node:net';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import type { GeneralImageLayerProgramPlanReply } from '@/lib/automation/generalImage/layerProgramContract';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageExperimentRequest } from '@/lib/automation/generalImage/protocol';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { CANDIDATE_CONTACT_SHEET_ID } from '@/lib/automation/generalImage/reviewContract';
import { createProgramMemoryStore } from '@/lib/automation/generalImage/roleProgramMemory';
import type {
  GeneralImageAsset,
  GeneralImageCanvasPort,
  GeneralImageDeliveryGateResult,
  GeneralImageExperimentOutcome,
  GeneralImageExperimentRequest,
  GeneralImageModelRequest,
  GeneralImageProposal,
} from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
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
import { GeneralImageRuntimeUnavailableError } from './dockerRunner';
import { prepareGeneralImageProgram } from './pythonPreludes';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerBackend } from './service';
import { WorkerComputePool } from './computePool';
import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';

// The rank cases need a removal pair that reaches the pairwise ranker. Since cx/w5-tie, `compareRemovalDrafts` keeps the
// incumbent at $0 when both drafts score clean, and both drafts on this synthetic panel do (penalty ~0.2), so those cases
// turn only a 'clean' verdict into 'tie' and record every real verdict. The clean rule is pinned in removalDraftSignals.test.ts.
const removalCompare = vi.hoisted(() => ({ cleanAsTie: false, decisions: [] as string[] }));
vi.mock('@/lib/automation/generalImage/sources/removalDraftSignals', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/sources/removalDraftSignals')>();
  return {
    ...actual,
    compareRemovalDrafts: (...args: Parameters<typeof actual.compareRemovalDrafts>) => {
      const result = actual.compareRemovalDrafts(...args);
      removalCompare.decisions.push(result.decidedBy);
      return removalCompare.cleanAsTie && result.decidedBy === 'clean'
        ? { challengerWins: false, decidedBy: 'tie' as const }
        : result;
    },
  };
});

const execFileAsync = promisify(execFile);
const TEST_ORIGIN = 'http://127.0.0.1:6311';
const TEST_TOKEN = 'f'.repeat(64);
const WORKER_IMAGE_ID = `sha256:${'b'.repeat(64)}`;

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

const activeClosers: Array<() => Promise<void>> = [];
const originalFetch = globalThis.fetch;

afterEach(async () => {
  globalThis.fetch = originalFetch;
  vi.unstubAllGlobals();
  removalCompare.cleanAsTie = false;
  removalCompare.decisions.length = 0;
  while (activeClosers.length > 0) {
    const close = activeClosers.pop()!;
    await close().catch(() => undefined);
  }
});

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => {
        if (addr && typeof addr === 'object') resolve(addr.port);
        else reject(new Error('Could not bind an ephemeral loopback port.'));
      });
    });
  });
}

function makePhotoAsset(options: {
  readonly width: number;
  readonly height: number;
  readonly backdropRgb: readonly [number, number, number];
  readonly productRgb: readonly [number, number, number];
  readonly cornerBadge?: boolean;
  readonly captions?: 0 | 1 | 2;
  readonly periodicSubject?: boolean;
  readonly grainAmplitude?: number;
  readonly markBox?: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
}): GeneralImageAsset {
  const { width, height, backdropRgb, productRgb } = options;
  const grainAmplitude = options.grainAmplitude ?? 0;
  const rgba = new Uint8Array(width * height * 4);
  const px0 = Math.round(width * 0.22);
  const py0 = Math.round(height * 0.22);
  const px1 = Math.round(width * 0.78);
  const py1 = Math.round(height * 0.78);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      const inProduct = x >= px0 && x < px1 && y >= py0 && y < py1;
      if (inProduct) {
        if (options.periodicSubject) {
          const stripe = (y % 8) < 4 ? 18 : -18;
          const grain = grainAmplitude > 0
            ? (((x * 37 + y * 73 + (x ^ y) * 19) % (grainAmplitude * 2 + 1)) - grainAmplitude)
            : 0;
          rgba[o] = Math.max(0, Math.min(255, productRgb[0] + stripe + grain));
          rgba[o + 1] = Math.max(0, Math.min(255, productRgb[1] + stripe + grain));
          rgba[o + 2] = Math.max(0, Math.min(255, productRgb[2] + stripe + grain));
        } else {
          rgba[o] = productRgb[0];
          rgba[o + 1] = productRgb[1];
          rgba[o + 2] = productRgb[2];
        }
      } else {
        rgba[o] = backdropRgb[0];
        rgba[o + 1] = backdropRgb[1];
        rgba[o + 2] = backdropRgb[2];
      }
      rgba[o + 3] = 255;
    }
  }
  if (options.cornerBadge) {
    const bx0 = width - Math.max(14, Math.round(width * 0.12));
    const by0 = height - Math.max(12, Math.round(height * 0.10));
    const bx1 = width - 4;
    const by1 = height - 4;
    for (let y = by0; y < by1; y += 1) {
      for (let x = bx0; x < bx1; x += 1) {
        const o = (y * width + x) * 4;
        rgba[o] = 198;
        rgba[o + 1] = 28;
        rgba[o + 2] = 36;
      }
    }
  }
  if (options.markBox) {
    const { x0, y0, x1, y1 } = options.markBox;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const o = (y * width + x) * 4;
        rgba[o] = 230;
        rgba[o + 1] = 24;
        rgba[o + 2] = 24;
      }
    }
  }
  const captions = options.captions ?? 0;
  if (captions >= 1) {
    // Centered top-margin caption, clear of the outer border band and product.
    const cx0 = Math.round(width * 0.36);
    const cx1 = Math.round(width * 0.64);
    for (let y = 12; y < 20; y += 1) {
      for (let x = cx0; x < cx1; x += 1) {
        const o = (y * width + x) * 4;
        rgba[o] = 24;
        rgba[o + 1] = 24;
        rgba[o + 2] = 24;
      }
    }
  }
  if (captions >= 2) {
    // Centered bottom-margin second caption, clear of the outer border band and product.
    const cx0 = Math.round(width * 0.36);
    const cx1 = Math.round(width * 0.64);
    for (let y = height - 20; y < height - 12; y += 1) {
      for (let x = cx0; x < cx1; x += 1) {
        const o = (y * width + x) * 4;
        rgba[o] = 24;
        rgba[o + 1] = 24;
        rgba[o + 2] = 24;
      }
    }
  }
  const encoded = encodeGeneralImagePixels(width, height, rgba)!;
  return Object.freeze({ id: 'source', name: 'photo.png', role: 'source' as const, ...encoded });
}

function makeCanvas(source: GeneralImageAsset): GeneralImageCanvasPort {
  let rev = 1;
  return {
    capture: async () => ({
      binding: { documentId: 'doc-v3b2', revision: rev, generation: 1 },
      asset: source,
      sourceKey: `src-${rev}`,
    }),
    publish: async req => {
      rev += 1;
      return {
        status: 'published',
        form: req.form,
        historyEntryId: `hist-${rev}`,
        layerId: `layer-${rev}`,
        binding: { documentId: 'doc-v3b2', revision: rev, generation: 1 },
        sourceKey: `src-${rev}`,
      };
    },
  };
}

function createRealPythonRunner(): GeneralImageComputeRunner {
  const tools = qualifiedGeneralImagePythonTools({
    imageId: WORKER_IMAGE_ID,
    revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
  });
  return {
    available: async () => true,
    qualifiedPythonTools: () => tools,
    async experiment(request: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentOutcome> {
      if (!parseGeneralImageExperimentRequest(request)) {
        throw new GeneralImageRuntimeUnavailableError();
      }
      const prepared = prepareGeneralImageProgram(request.program);
      if (!prepared) {
        return { kind: 'refused', diagnostic: { stage: 'compile', code: 'resource-limit', exceptionClass: null, programLine: null } };
      }
      const child = execFileAsync(resolveIsolatedPython(), ['-I', '-c', PYTHON_BOOTSTRAP], {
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

function stubRunner(): GeneralImageComputeRunner {
  return {
    available: async () => true,
    qualifiedPythonTools: () => null,
    experiment: async () => ({
      kind: 'refused',
      diagnostic: { stage: 'runtime', code: 'runtime-unavailable', exceptionClass: null, programLine: null },
    }),
    cancel: async () => {},
  };
}

async function startLoopbackWorker(
  propose: (req: GeneralImageModelRequest) => GeneralImageProposal,
  runner = stubRunner(),
  slots?: number,
) {
  const port = await freePort();
  const requests: GeneralImageModelRequest[] = [];
  const backend: GeneralImageWorkerBackend = {
    status: async () => candidateFixtureStatus,
    propose: async req => {
      requests.push(req);
      return generalImageTestTurn(req, propose(req));
    },
    imageEdit: async () => {
      throw new Error('Paid imageEdit must not be called in $0 loopback tests.');
    },
  };
  const readySamStatus: Sam31Status = {
    version: SAM31_VERSION,
    state: 'ready',
    modelId: SAM31_MODEL_ID,
    checkpointSha256: SAM31_CHECKPOINT_SHA256,
    backend: 'mps',
    capabilities: ['interactive', 'text'],
  };
  const computePool = slots === undefined ? undefined : new WorkerComputePool({ slots });
  if (computePool) activeClosers.push(async () => { computePool.close(); });
  const service = createGeneralImageWorkerService({
    origin: TEST_ORIGIN,
    port,
    token: TEST_TOKEN,
    backend,
    runner,
    computePool,
    sam31: {
      snapshot: () => readySamStatus,
      status: async () => readySamStatus,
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
        elapsedMs: { encode: 0, decode: 0 },
      }),
      close: async () => {},
    },
  });
  await service.listen();
  activeClosers.push(() => service.close());
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  const layerSourceRequests: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (rawUrl.endsWith('/v1/layer-source')) layerSourceRequests.push(rawUrl);
    const rewritten = rawUrl.replace('http://127.0.0.1:48732', `http://127.0.0.1:${port}`);
    const headers = new Headers(init?.headers);
    if (!headers.has('Origin')) headers.set('Origin', TEST_ORIGIN);
    return originalFetch(rewritten, { ...init, headers });
  }) as typeof fetch;
  const client = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${TEST_TOKEN}`);
  return { client, requests, layerSourceRequests };
}

describe('real loopback worker path: program memory safety, slider steering safety, and competition gaps', () => {
  it('advertises the smaller of the worker and host capacity and cancels every active source', async () => {
    const started: AbortSignal[] = [];
    const { client } = await startLoopbackWorker(() => { throw new Error('Planner must not run.'); }, {
      ...stubRunner(),
      maxConcurrentJobs: 3,
      qualifiedPythonTools: () => qualifiedGeneralImagePythonTools({
        imageId: `sha256:${'f'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
      }),
      experiment: (_request, signal) => {
        started.push(signal);
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      },
    }, 2);
    const controller = new AbortController();
    const status = await client.status(controller.signal);
    expect(status.layerSourceConcurrency).toBe(2);
    const { width, height, rgbaBase64 } = makePhotoAsset({
      width: 96, height: 96, backdropRgb: [230, 230, 230], productRgb: [120, 120, 120],
    });
    const taskId = 'stop-competing-sources';
    const requests = Promise.allSettled(Array.from({ length: status.layerSourceConcurrency! }, () =>
      client.runLayerSource!({
        version: GENERAL_IMAGE_PROTOCOL, taskId, kind: 'recolor-surface', crop: { width, height, rgbaBase64 },
        alpha8Base64: Buffer.alloc(width * height, 255).toString('base64'), targetRgb: [50, 30, 150],
        strength: 1, featherPx: 0, protectHardware: false, unmixEdges: false,
      }, controller.signal)));
    try {
      await vi.waitFor(() => expect(started).toHaveLength(2));
      await client.cancel(taskId);
      expect(started.every(signal => signal.aborted)).toBe(true);
      expect((await requests).every(result => result.status === 'rejected')).toBe(true);
    } finally {
      controller.abort();
      await requests;
    }
  });

  it('enforces program memory admission safety end-to-end: refuses look-verdict admission, requires 2 distinct photos before 0-plan-token reuse, keeps earlier intent wording local, adapts scene-normalised tone/backdrop, and retires bad memory', async () => {
    let reviewMode: 'look' | 'clean' = 'look';
    let rejectStartingDiff = false;
    const seenPlanRequests: GeneralImageModelRequest[] = [];
    const seenReviewRequests: GeneralImageModelRequest[] = [];

    const { client } = await startLoopbackWorker(req => {
      if (req.layerProgram?.mode === 'review') {
        seenReviewRequests.push(req);
        if (reviewMode === 'look') {
          const targetLayerId = req.layerProgram.review?.allowedLayerIds[0] ?? 'brighten-product';
          return {
            kind: 'layer-program-review',
            findings: [{
              layerId: targetLayerId,
              primitive: 'surface',
              about: 'what',
              result: 'unclear',
              box: null,
              preExisting: false,
              matchesControl: false,
              note: 'Shadow tone looks slightly muddy.',
            }],
            summary: 'Advisory look finding.',
          };
        }
        return { kind: 'layer-program-review', findings: [], summary: 'Clean.' };
      }
      if (req.layerProgram?.mode === 'repair') {
        return {
          kind: 'layer-program-cannot-meet',
          layerId: req.layerProgram.repair?.targetLayerId ?? null,
          reason: 'Shadow tone looks slightly muddy.',
          deliverBestDraft: true,
          summary: 'Inspect the draft before keeping.',
        };
      }
      seenPlanRequests.push(req);
      const productPick = req.layerProgram?.scene.parts.find(p => p.kind === 'product')?.pick ?? 1;
      if (req.layerProgram?.startingProgram) {
        const layer = req.layerProgram.startingProgram.pre[0]!;
        return {
          kind: 'layer-program-diff',
          intent: rejectStartingDiff ? [] : [{ id: 'diff-i-1', layerId: layer.id, say: 'Brighten the dark product without clipping highlights.' }],
          queries: [],
          removeLayerIds: [],
          upsertPre: [{
            id: layer.id,
            kind: 'adjust',
            where: { pick: productPick },
            node: { type: 'exposure', params: { exposure: 1.0 } },
          }],
          reframe: null,
          keepReframe: true,
          upsertPost: [],
          summary: 'Adapted remembered brightness.',
        };
      }
      const plan: GeneralImageLayerProgramPlanReply = {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-brighten', layerId: 'brighten-product', say: 'Brighten the dark product without clipping highlights.' }],
        queries: [],
        pre: [{
          id: 'brighten-product',
          kind: 'adjust',
          where: { pick: productPick },
          node: { type: 'exposure', params: { exposure: 1.0 } },
        }],
        reframe: null,
        post: [],
        summary: 'Brighten product.',
      };
      return plan;
    });

    const memory = createProgramMemoryStore();
    const darkPhoto1 = makePhotoAsset({ width: 96, height: 96, backdropRgb: [242, 240, 236], productRgb: [58, 62, 72] });
    const darkPhoto2 = makePhotoAsset({ width: 96, height: 96, backdropRgb: [238, 240, 244], productRgb: [64, 68, 76] });
    const brightPhoto3 = makePhotoAsset({ width: 96, height: 96, backdropRgb: [245, 245, 245], productRgb: [224, 224, 226] });
    const dimPhoto4 = makePhotoAsset({ width: 96, height: 96, backdropRgb: [240, 240, 240], productRgb: [86, 90, 96] });

    const runAndKeep = async (photo: GeneralImageAsset, goal: string, humanKeep = false) => {
      const controller = createGeneralImageTaskController(client, makeCanvas(photo), { programMemory: memory });
      await controller.start({
        goal,
        assets: [photo],
        binding: { documentId: 'doc-v3b2', revision: 1, generation: 1 },
        nativeSourceSize: { width: photo.width, height: photo.height },
        sharePreviews: true,
        sourceKey: 'src-1',
        maxImageCostMicros: 0,
        maxModelCostMicros: 1_000_000,
      });
      const kept = await controller.keep(humanKeep ? 'human' : undefined);
      await new Promise(resolve => setTimeout(resolve, 20));
      const snap = controller.getSnapshot();
      controller.dispose();
      return { kept, snap };
    };

    // 1. Keep with 'look' verdict MUST NOT admit to memory!
    reviewMode = 'look';
    const lookRes = await runAndKeep(darkPhoto1, 'Brighten the product.', true);
    expect(lookRes.kept.status).toBe('published');
    expect(memory.list()).toHaveLength(0);

    // 2. Clean Keep on Photo 1 admits an unqualified entry (1 distinct photo -> NOT eligible for 0-plan-token reuse).
    reviewMode = 'clean';
    await runAndKeep(darkPhoto1, 'Brighten the product.');
    expect(memory.list()).toHaveLength(1);
    const planCountAfterPhoto1 = seenPlanRequests.length;

    // Photo 2 still plans, with the symbolic steps and a static label.
    await runAndKeep(darkPhoto2, 'Brighten the product.');
    expect(seenPlanRequests.length).toBe(planCountAfterPhoto1 + 1);
    const photo2Plan = seenPlanRequests[seenPlanRequests.length - 1]!;
    expect(photo2Plan.layerProgram?.startingProgram?.intent[0]?.say).toBe(COPY.rememberedStep(1));

    // Now qualified on 2 distinct photos!
    expect(memory.list()[0]?.qualifiedPhotoHashes).toHaveLength(2);
    const planCountAfterPhoto2 = seenPlanRequests.length;

    // 4. Adversarial bright Photo 3: MUST NOT blast Photo 1's +1.0 EV at 0 plan tokens -> falls back to Plan!
    await runAndKeep(brightPhoto3, 'Brighten the product.');
    expect(seenPlanRequests.length).toBe(planCountAfterPhoto2 + 1);
    const planCountAfterBright = seenPlanRequests.length;

    // 5. Moderately dim Photo 4: qualified memory runs at ZERO plan tokens with adapted scene-normalized EV,
    //    AND when visual review flags 'look', recordFailure demotes it so the next run cannot auto-run at 0 tokens!
    reviewMode = 'look';
    const dimRes = await runAndKeep(dimPhoto4, 'Brighten the product.', true);
    expect(seenPlanRequests.length).toBe(planCountAfterBright);
    expect(dimRes.snap.layerProgramVerdict?.state).toBe('look');
    expect(memory.list()[0]?.consecutiveFailures).toBe(1);
    expect(memory.list()[0]?.failureCount).toBe(1);

    // 6. Unrelated request on a plain-backdrop photo must NOT receive a startingProgram from the raised near-match bar.
    reviewMode = 'clean';
    const planCountBeforeUnrelated = seenPlanRequests.length;
    await runAndKeep(darkPhoto2, 'Recolour the jacket to emerald green.');
    expect(seenPlanRequests.length).toBe(planCountBeforeUnrelated + 1);
    expect(seenPlanRequests[seenPlanRequests.length - 1]?.layerProgram?.startingProgram).toBeUndefined();

    memory.clear();
    await runAndKeep(darkPhoto1, 'Brighten the product.');
    rejectStartingDiff = true;
    const planCountBeforeRejectedDiff = seenPlanRequests.length;
    const afterRejectedDiff = await runAndKeep(darkPhoto2, 'Brighten the product.');
    const recoveryPlans = seenPlanRequests.slice(planCountBeforeRejectedDiff);
    expect(recoveryPlans).toHaveLength(2);
    expect(recoveryPlans[0]?.layerProgram?.startingProgram).toBeDefined();
    expect(recoveryPlans[1]?.layerProgram?.startingProgram).toBeUndefined();
    expect(afterRejectedDiff.kept.status).toBe('published');
    expect(memory.list()[0]?.failureCount).toBe(1);
  });

  it('enforces adversarial scenes over loopback: two captions never widen to a union, and a different backdrop colour adapts to photo 2', async () => {
    const planRequests: GeneralImageModelRequest[] = [];
    let currentBackdropRgb: readonly [number, number, number] = [244, 224, 198];
    const { client } = await startLoopbackWorker(req => {
      if (req.layerProgram?.mode === 'review') {
        return { kind: 'layer-program-review', findings: [], summary: 'Clean.' };
      }
      if (req.layerProgram?.mode === 'repair') {
        return {
          kind: 'layer-program-cannot-meet',
          layerId: req.layerProgram.repair?.targetLayerId ?? null,
          reason: 'Stop repair.',
          deliverBestDraft: true,
          summary: 'Inspect draft.',
        };
      }
      planRequests.push(req);
      const captionPart = req.layerProgram?.scene.parts.find(p => p.id.startsWith('margin-mark:') || p.kind === 'mark');
      const captionPick = captionPart?.pick ?? req.layerProgram?.scene.parts[0]?.pick ?? 1;
      const bgFill: [number, number, number] = [currentBackdropRgb[0], currentBackdropRgb[1], currentBackdropRgb[2]];
      if (req.layerProgram?.startingProgram) {
        const layer = req.layerProgram.startingProgram.pre[0]!;
        return {
          kind: 'layer-program-diff',
          intent: [{ id: 'diff-cap', layerId: layer.id, say: 'Clean the single margin caption into the backdrop.' }],
          queries: [],
          removeLayerIds: [],
          upsertPre: [{
            id: layer.id,
            kind: 'patch',
            where: { pick: captionPick },
            source: { fill: bgFill },
            detail: 'none',
          }],
          reframe: null,
          keepReframe: true,
          upsertPost: [],
          summary: 'Adapted caption cleanup.',
        };
      }
      const plan: GeneralImageLayerProgramPlanReply = {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-cap', layerId: 'clean-caption', say: 'Clean the single margin caption into the backdrop.' }],
        queries: [],
        pre: [{
          id: 'clean-caption',
          kind: 'patch',
          where: { pick: captionPick },
          source: { fill: bgFill },
          detail: 'none',
        }],
        reframe: null,
        post: [],
        summary: 'Clean single caption.',
      };
      return plan;
    });

    const memory = createProgramMemoryStore();
    const warm1 = makePhotoAsset({ width: 160, height: 160, backdropRgb: [244, 224, 198], productRgb: [72, 76, 84], captions: 1 });
    const warm2 = makePhotoAsset({ width: 160, height: 160, backdropRgb: [240, 220, 194], productRgb: [80, 82, 90], captions: 1 });
    const cool1 = makePhotoAsset({ width: 160, height: 160, backdropRgb: [194, 212, 238], productRgb: [76, 80, 88], captions: 1 });
    const twoCaptions = makePhotoAsset({ width: 160, height: 160, backdropRgb: [210, 220, 232], productRgb: [76, 80, 88], captions: 2 });

    const runAndKeep = async (photo: GeneralImageAsset, backdropRgb: readonly [number, number, number]) => {
      currentBackdropRgb = backdropRgb;
      const controller = createGeneralImageTaskController(client, makeCanvas(photo), { programMemory: memory });
      await controller.start({
        goal: 'Remove the caption at the top.',
        assets: [photo],
        binding: { documentId: 'doc-adv', revision: 1, generation: 1 },
        nativeSourceSize: { width: photo.width, height: photo.height },
        sharePreviews: true,
        sourceKey: 'src-1',
        maxImageCostMicros: 0,
        maxModelCostMicros: 1_000_000,
      });
      await controller.keep();
      await new Promise(resolve => setTimeout(resolve, 20));
      const snap = controller.getSnapshot();
      controller.dispose();
      return snap;
    };

    // Qualify on 2 distinct single-caption warm-backdrop photos.
    await runAndKeep(warm1, [244, 224, 198]);
    await runAndKeep(warm2, [240, 220, 194]);
    expect(memory.list()).toHaveLength(1);
    expect(memory.list()[0]?.qualifiedPhotoHashes).toHaveLength(2);
    const plansAfterQual = planRequests.length;

    // 1. Different backdrop colour (cool blue [194, 212, 238]): 0-plan-token memory MUST adapt to cool1's backdrop RGB, NOT warm1's [244, 224, 198]!
    const coolSnap = await runAndKeep(cool1, [194, 212, 238]);
    expect(planRequests.length).toBe(plansAfterQual);
    const coolOut = decodeGeneralImagePixels(coolSnap.candidates[coolSnap.candidates.length - 1]!.pixels)!;
    // Check inside the cleaned top-center caption area (x=80, y=16): must match cool1's blue backdrop, not warm1's tan!
    const capOff = (16 * 160 + 80) * 4;
    expect(coolOut[capOff + 2]!).toBeGreaterThan(coolOut[capOff]! + 15);

    // 2. Two-caption photo: selection='one' MUST NOT widen into a union of both captions -> falls back to Plan!
    await runAndKeep(twoCaptions, [210, 220, 232]);
    expect(planRequests.length).toBe(plansAfterQual + 1);
  });

  it('checks a steered post-frame layer on the output grid, preserves review doubts, and vetoes person-identity failures', async () => {
    const { client, requests } = await startLoopbackWorker(req => {
      if (req.layerProgram?.mode === 'review') {
        const targetLayerId = req.layerProgram.review?.allowedLayerIds[0] ?? 'tone-1';
        return {
          kind: 'layer-program-review',
          findings: [{
            layerId: targetLayerId,
            primitive: 'surface',
            about: 'what',
            result: 'fail',
            box: null,
            preExisting: false,
            matchesControl: false,
            note: 'Highlight edge still looks harsh.',
          }],
          summary: 'Advisory look finding.',
        };
      }
      if (req.layerProgram?.mode === 'repair') {
        return {
          kind: 'layer-program-cannot-meet',
          layerId: req.layerProgram.repair?.targetLayerId ?? null,
          reason: 'Highlight edge still looks harsh.',
          deliverBestDraft: true,
          summary: 'Inspect the draft before keeping.',
        };
      }
      const productPick = req.layerProgram?.scene.parts.find(p => p.kind === 'product')?.pick ?? 1;
      const plan: GeneralImageLayerProgramPlanReply = {
        kind: 'layer-program-plan',
        intent: [
          { id: 'i-frame', layerId: 'reframe', say: 'Widen the frame.' },
          { id: 'i-tone', layerId: 'tone-1', say: 'Brighten the product.' },
        ],
        pre: [],
        queries: [],
        reframe: { kind: 'frame', width: 144, height: 80, square: false, margin: 0, marginPixels: null, padding: 'auto' },
        post: [{ id: 'tone-1', kind: 'adjust', where: { pick: productPick }, node: { type: 'exposure', params: { exposure: 0.6 } } }],
        summary: 'Widen the frame and brighten the product.',
      };
      return plan;
    });

    const photo = makePhotoAsset({ width: 80, height: 80, backdropRgb: [240, 240, 240], productRgb: [70, 76, 84] });
    const personMask = new Uint8Array(photo.width * photo.height);
    let gateFail = false;
    const gateSpy = vi.fn(async (): Promise<GeneralImageDeliveryGateResult> => (
      gateFail
        ? { pass: false, failures: ['person-identity'], measured: ['person-identity'] }
        : { pass: true, failures: [], measured: ['person-identity'] }
    ));

    const controller = createGeneralImageTaskController(client, makeCanvas(photo), {
      deliveryPolicy: { gate: gateSpy, gateVetoesAccept: true },
      layerProgramHooks: { personMask },
    });
    await controller.start({
      goal: 'Brighten the product.',
      assets: [photo],
      binding: { documentId: 'doc-steer', revision: 1, generation: 1 },
      nativeSourceSize: { width: photo.width, height: photo.height },
      sharePreviews: true,
      sourceKey: 'src-1',
      maxImageCostMicros: 0,
      maxModelCostMicros: 1_000_000,
    });

    const beforeSteer = controller.getSnapshot();
    expect(beforeSteer.layerProgramVerdict?.state).toBe('look');
    expect(beforeSteer.layerProgramVerdict?.doubts[0]?.note).toContain('Highlight edge');
    const callsBeforeSteer = gateSpy.mock.calls.length;

    // 1. Slider nudge with passing deliveryGate MUST preserve the prior 'look' doubt (NEVER turn 'look' into 'clean').
    const okSteer = await controller.steerLayerProgram!({
      kind: 'adjust-param',
      layerId: 'tone-1',
      paramName: 'exposure',
      value: 0.4,
    });
    expect(okSteer).toBe(true);
    expect(gateSpy.mock.calls.length).toBeGreaterThan(callsBeforeSteer);
    const afterSteer = controller.getSnapshot();
    expect(afterSteer.layerProgramVerdict?.state).toBe('look');
    expect(afterSteer.layerProgramVerdict?.doubts.some(d => d.note.includes('Highlight edge'))).toBe(true);
    expect(afterSteer.layerProgramVerdict?.doubts.every(d => d.from === 'review')).toBe(true);
    expect(afterSteer.phase).toBe('partial');
    expect(afterSteer.candidates.at(-1)?.pixels).toMatchObject({ width: 144, height: 80 });
    expect(afterSteer.candidates.at(-1)?.pixels.rgbaBase64).not.toBe(beforeSteer.candidates.at(-1)?.pixels.rgbaBase64);

    // 2. Slider nudge when deliveryGate fails on person-identity MUST veto (phase: 'partial', delivery: null).
    gateFail = true;
    const vetoedSteer = await controller.steerLayerProgram!({
      kind: 'adjust-param',
      layerId: 'tone-1',
      paramName: 'exposure',
      value: 0.8,
    });
    expect(vetoedSteer).toBe(true);
    const afterVeto = controller.getSnapshot();
    expect(afterVeto.phase).toBe('partial');
    expect(afterVeto.delivery).toBeNull();
    expect(afterVeto.unmet).toContain('person-identity');

    gateFail = false;
    expect(await controller.steerLayerProgram!({
      kind: 'adjust-param', layerId: 'tone-1', paramName: 'exposure', value: 0,
    })).toBe(true);
    const neutral = controller.getSnapshot();
    expect(neutral).toMatchObject({
      phase: 'partial',
      delivery: { basis: 'minor' },
      layerProgramVerdict: { state: 'look' },
    });
    expect(neutral.layerProgramVerdict?.doubts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        layerId: 'tone-1', from: 'measured', primitive: 'edit-effect', gating: false,
        note: expect.stringContaining('zero changed pixels'),
      }),
    ]));

    personMask[40 * photo.width + 40] = 255;
    expect(await controller.steerLayerProgram!({
      kind: 'adjust-param', layerId: 'tone-1', paramName: 'exposure', value: 0.6,
    })).toBe(true);
    const blocked = controller.getSnapshot();
    expect(blocked.layerProgramVerdict?.doubts).toEqual(expect.arrayContaining([
      expect.objectContaining({ layerId: 'tone-1', from: 'measured', primitive: 'protected-detail', gating: true }),
    ]));
    expect(blocked.candidates.at(-1)?.id).toBe(neutral.candidates.at(-1)?.id);
    expect(requests.filter(req => req.layerProgram?.mode === 'review')).toHaveLength(1);
    controller.dispose();
  });

  it.each(['clean', 'skipped', 'unboxed', 'control flaw', 'protected crossover'] as const)('checks rank admission and box localization with %s', async review => {
    const rankRequests: GeneralImageModelRequest[] = [];
    const reviewRequests: GeneralImageModelRequest[] = [];
    const planRequests: GeneralImageModelRequest[] = [];
    const crossesProtectedPanel = review === 'protected crossover';
    removalCompare.cleanAsTie = true;

    const { client, layerSourceRequests } = await startLoopbackWorker(req => {
      if (req.layerProgram?.mode === 'review' && req.layerProgram.review?.candidateLabels) {
        rankRequests.push(req);
        return {
          kind: 'layer-program-rank',
          decision: {
            winner: 'A',
            ranking: ['A', 'B'],
            reason: 'The left draft has only a tiny edge seam.',
            defectBox: { left: 4000, top: 4000, right: 6000, bottom: 6000 },
          },
        };
      }
      if (req.layerProgram?.mode === 'review') {
        reviewRequests.push(req);
        return {
          kind: 'layer-program-review',
          findings: review === 'unboxed' || review === 'control flaw' ? [{
            layerId: 'l-mark', primitive: 'seam', about: 'what', result: review === 'unboxed' ? 'unclear' : 'fail', box: null,
            preExisting: review === 'control flaw', matchesControl: review === 'control flaw',
            note: 'A faint seam remains.',
          }] : [],
          summary: 'Reviewed.',
        };
      }
      if (req.layerProgram?.mode === 'repair') {
        return {
          kind: 'layer-program-cannot-meet',
          layerId: req.layerProgram.repair?.targetLayerId ?? null,
          reason: 'Keep ranked draft for inspection.',
          deliverBestDraft: true,
          summary: 'Inspect ranked draft.',
        };
      }
      planRequests.push(req);
      const plan: GeneralImageLayerProgramPlanReply = {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-rm', layerId: 'l-mark', say: 'Remove the red mark from the striped surface.' }],
        queries: [{ id: 'q-mark', query: { kind: 'mark-stroke', near: crossesProtectedPanel
          ? { left: 1000, top: 4000, right: 9000, bottom: 6000 }
          : { left: 2450, top: 4500, right: 7550, bottom: 5200 } } }],
        pre: [{ id: 'l-mark', kind: 'patch', where: { part: 'q-mark' }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Remove mark.',
      };
      return plan;
    }, createRealPythonRunner());

    // Keep the wide, thin mark within the striped panel so the donor can compete without touching protected product.
    // Four native-grid tiles exceed the default 1024 px preview width. Subtle surface grain keeps donor texture above
    // flat match-ring's zero speckle so real /v1/layer-source finalists reach pairwise review without stubbing runSource.
    const largeStripedPhoto = makePhotoAsset({
      width: crossesProtectedPanel ? 460 : 680,
      height: 460,
      backdropRgb: [240, 240, 240],
      productRgb: [120, 125, 130],
      periodicSubject: true,
      grainAmplitude: crossesProtectedPanel ? 0 : 4,
      markBox: crossesProtectedPanel ? { x0: 60, y0: 210, x1: 400, y1: 234 } : { x0: 170, y0: 210, x1: 510, y1: 234 },
    });

    const controller = createGeneralImageTaskController(client, makeCanvas(largeStripedPhoto), {
      ...(review === 'skipped' ? { layerProgramHooks: { deriveChecks: () => [] } } : {}),
    });
    await controller.start({
      goal: 'Remove the red mark from the striped surface.',
      assets: [largeStripedPhoto],
      binding: { documentId: 'doc-compete', revision: 1, generation: 1 },
      nativeSourceSize: { width: largeStripedPhoto.width, height: largeStripedPhoto.height },
      sharePreviews: true,
      sourceKey: 'src-1',
      maxImageCostMicros: 0,
      maxModelCostMicros: 1_000_000,
    });

    // 1. Both ranking and review ran over real HTTP /v1/turn billed as role: 'critic', route: 'critic' (never 'planner'/'routine').
    expect(planRequests.length).toBe(1);
    expect(planRequests[0]?.role).toBe('planner');
    if (crossesProtectedPanel) {
      // The donor has no writable mark pixels after the product and clean-surface limits, so it never reaches the
      // finals. The measured mark removal (which now synthesises the covered surface instead of refusing, englama)
      // may meet the flat baseline in one pairwise review.
      expect(rankRequests.length).toBeLessThanOrEqual(1);
      for (const request of rankRequests) expect(request.layerProgram?.review?.instructions).not.toContain('inpaint:donor');
      controller.dispose();
      return;
    }
    expect(layerSourceRequests.length).toBeGreaterThan(0);
    // The real $0 comparison ran and judged the pair clean; only that verdict was turned into a tie above.
    expect(removalCompare.decisions).toContain('clean');
    expect(rankRequests.length).toBe(1);
    expect(rankRequests[0]?.role).toBe('critic');
    expect(rankRequests[0]?.routing).toEqual({ route: 'critic', reason: 'critic' });
    expect(reviewRequests).toHaveLength(review === 'skipped' ? 0 : 1);
    if (review !== 'skipped') {
      expect(reviewRequests[0]?.role).toBe('critic');
      expect(reviewRequests[0]?.routing).toEqual({ route: 'critic', reason: 'critic' });
    }

    // 2. Contact sheet arrived at native 1:1 resolution (> 1024 px wide, NEVER downscaled to 1024 px)!
    const sheetPreview = rankRequests[0]!.previews.find(p => p.assetId === CANDIDATE_CONTACT_SHEET_ID);
    expect(sheetPreview).toBeDefined();
    expect(sheetPreview!.width).toBeGreaterThan(1024);

    const snap = controller.getSnapshot();
    if (review === 'unboxed') {
      expect(snap.layerProgramVerdict?.doubts).toEqual([expect.objectContaining({
        layerId: 'l-mark', primitive: 'seam', note: 'A faint seam remains.',
        box: { left: 4000, top: 4000, right: 6000, bottom: 6000 },
      })]);
    } else {
      expect(snap.phase).toBe('ready');
      expect(snap.layerProgramVerdict).toEqual({ state: 'clean', doubts: [] });
    }
    controller.dispose();
  });

  it('refuses ground-composite fail-closed when no floor plane is grounded instead of passing req.alpha \\ subjectAlpha as floor', async () => {
    const photo = makePhotoAsset({ width: 96, height: 96, backdropRgb: [236, 236, 238], productRgb: [90, 96, 108] });
    const workingBytes = decodeGeneralImagePixels(photo)!;
    const sceneModel = buildTier0SceneModel({
      pixels: photo,
      nativeSize: { width: photo.width, height: photo.height },
      documentRevision: 'doc-comp:1',
      sourceSha256: 'c'.repeat(64),
    });
    const runLayerSourceSpy = vi.fn(async () => ({
      kind: 'refused' as const,
      sourceKind: 'op:ground-composite',
      reason: 'should never be dispatched without a grounded floor mask',
    }));
    const runSource = createGeneralImageProgramWorkerSources(
      {
        status: async () => candidateFixtureStatus,
        propose: async () => { throw new Error('unused'); },
        experiment: async () => { throw new Error('unused'); },
        imageEdit: async () => { throw new Error('unused'); },
        cancel: async () => undefined,
        runLayerSource: runLayerSourceSpy,
      },
      {
        source: photo,
        workingBytes,
        nativeSize: { width: photo.width, height: photo.height },
        assets: [photo],
        layerSources: ['ground-composite'],
        sceneModel,
        taskId: 'task-comp-no-floor',
        signal: new AbortController().signal,
        dispatchGenerativeSource: async () => { throw new Error('unused'); },
      },
    );
    const fullAlpha = new Uint8Array(photo.width * photo.height).fill(255);
    const emptyRing = new Uint8Array(photo.width * photo.height);
    await expect(
      runSource(
        { op: 'ground-composite', params: { harmonize: 0.5, contact: 0.6 } },
        { width: photo.width, height: photo.height, roi: { x: 0, y: 0, width: photo.width, height: photo.height }, data: workingBytes },
        fullAlpha,
        emptyRing,
      ),
    ).rejects.toThrow(SourceUnavailableError);
    expect(runLayerSourceSpy).not.toHaveBeenCalled();
  });
});
