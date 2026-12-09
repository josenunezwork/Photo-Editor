import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { afterEach, vi } from 'vitest';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { type LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION } from '@/lib/segmentation/sam31Protocol';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type Sam31WorkerRunner } from './service';

export const origin = 'http://127.0.0.1:6297';
export const token = 'f'.repeat(64);
export const size = { width: 800, height: 600 };

export const scene: LayerProgramWireScene = {
  native: size,
  working: size,
  backdrop: 'plain',
  subject: { x: 140, y: 90, width: 380, height: 420 },
  tilt: null,
  corners: ['bottom-right'],
  logoReference: false,
  upscale: false,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Locker', box: { left: 1750, top: 1500, right: 6500, bottom: 8500 }, reliable: true },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
    { pick: 3, id: 'corner_bottom_right', kind: 'mark', label: 'Corner badge', box: { left: 7500, top: 8800, right: 10000, bottom: 10000 }, reliable: true },
  ],
};

export const baseRequest: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL,
  taskId: 'layer-program-http-task',
  intentEpoch: 0,
  role: 'planner',
  goal: 'Remove the corner badge and center the locker in a square frame.',
  routingPolicyId: candidateFixtureStatus.modelRouting.policyId,
  routing: { route: 'routine', reason: 'routine' },
  shareEvidence: true,
  planAllowed: false,
  imageServicesAllowed: false,
  maxImageCostMicros: 0,
  maxModelCostMicros: 400_000,
  previousProgram: null,
  feedback: '',
  userDirections: [],
  journal: [],
  observations: [],
  step: 1,
  requirements: [{ id: 'req-1', text: 'Remove the corner badge and center the locker in a square frame.', status: 'open' }],
  remainingInspections: 0,
  remainingExperiments: 8,
  assets: [{ id: 'source', role: 'source', name: 'Product', ...size }],
  layerProgram: {
    mode: 'plan',
    scene,
    refusedRungs: [],
  },
  previews: [
    renderGeneralImagePreviewFromBytes(
      size.width,
      size.height,
      new Uint8Array(size.width * size.height * 4).fill(255),
      'source',
      'source',
      GENERAL_IMAGE_OPERATION_PREVIEW_EDGE,
    ),
  ],
};

let service: ReturnType<typeof createGeneralImageWorkerService> | undefined;
afterEach(async () => {
  await service?.close();
  service = undefined;
});

export async function startService(
  reply: GeneralImageProposal | GeneralImageWorkerBackend['propose'],
  imageBackend?: Pick<GeneralImageWorkerBackend, 'imageEdit' | 'status'>,
  sam31?: Sam31WorkerRunner,
) {
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(error => (error || !address || typeof address === 'string'
        ? reject(error ?? new Error('No port'))
        : resolve(address.port)));
    });
  });
  const propose = vi.fn<GeneralImageWorkerBackend['propose']>(
    typeof reply === 'function' ? reply : async turn => generalImageTestTurn(turn, reply),
  );
  service = createGeneralImageWorkerService({
    origin,
    port,
    token,
    ...(sam31 ? { sam31 } : {}),
    backend: {
      status: async () => candidateFixtureStatus,
      propose,
      imageEdit: vi.fn(),
      ...imageBackend,
    },
    runner: {
      available: async () => true,
      experiment: vi.fn(),
      cancel: async () => {},
    },
  });
  await service.listen();
  return { baseUrl: `http://127.0.0.1:${port}`, propose };
}

export const noPeople: Sam31WorkerRunner = {
  status: async () => ({
    version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID,
    checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', capabilities: ['interactive', 'text'],
  }),
  segment: async input => ({
    version: SAM31_VERSION, requestId: input.requestId, sourceSha256: input.source.sha256,
    width: input.source.width, height: input.source.height, modelId: SAM31_MODEL_ID,
    checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: input.mode,
    masks: [], detectedCount: 0, hasMore: false, elapsedMs: { encode: 0, decode: 0 },
  }),
  close: async () => {},
};

export const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export function connect(baseUrl: string) {
  const transport = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const target = new URL(url);
    if (target.origin !== 'http://127.0.0.1:48732') throw Error('Unexpected test destination');
    return transport(baseUrl + target.pathname + target.search, {
      ...init, headers: { ...init?.headers, Origin: origin },
    });
  });
  return createGeneralImageWorkerClient(`http://127.0.0.1:48732#${token}`);
}

