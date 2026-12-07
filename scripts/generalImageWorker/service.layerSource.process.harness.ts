import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { resolve } from 'node:path';
import { createServer } from 'node:net';
import { afterEach, vi } from 'vitest';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageExperimentRequest } from '@/lib/automation/generalImage/protocol';
import { GeneralImageRuntimeUnavailableError } from './dockerRunner';
import { type GeneralImageAsset, type GeneralImageExperimentOutcome, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { prepareGeneralImageProgram } from './pythonPreludes';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerBackend } from './service';
import { createImageProviderFallback } from './imageProviderFallback';
import { createGeneralImageMixedBackend } from './mixedBackend';

export const execFileAsync = promisify(execFile);

export const TEST_ORIGIN = 'http://127.0.0.1:6309';
export const TEST_TOKEN = 'e'.repeat(64);
export const WORKER_IMAGE_ID = `sha256:${'a'.repeat(64)}`;

/**
 * Minimal in-process Python harness mirroring the container's bootstrap contract so tests execute
 * the real Python solvers (`donorInpaint.py`, `recolorToTarget.py`, `measuredMarkRemoval.py`,
 * `floorShadowComposite.py`, etc.) without mocking or aliasing Sources.
 */
export const PYTHON_BOOTSTRAP = `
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

export function createRealPythonRunner(options: { readonly includeLama?: boolean; readonly qualified?: boolean } = {}): GeneralImageComputeRunner {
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

export function makePeriodicStripedPhoto(width: number, height: number, grainAmplitude = 0): {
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

export function makeStudioProductPhoto(width: number, height: number): GeneralImageAsset {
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

export async function freePort(): Promise<number> {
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
export const originalFetch = globalThis.fetch;

afterEach(async () => {
  globalThis.fetch = originalFetch;
  vi.unstubAllGlobals();
  await activeService?.close();
  activeService = undefined;
});

export async function startLoopbackWorker(options: {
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
