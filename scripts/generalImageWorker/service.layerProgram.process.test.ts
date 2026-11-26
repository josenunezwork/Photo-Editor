import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GENERAL_IMAGE_LAYER_PROGRAM_FEATURE,
  GENERAL_IMAGE_LAYER_PROGRAM_HEADER,
  type GeneralImageLayerProgramPlanReply,
  type LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageModelRequest,
  type GeneralImageProposal,
} from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend } from './service';

const origin = 'http://127.0.0.1:6297';
const token = 'f'.repeat(64);
const size = { width: 800, height: 600 };

const scene: LayerProgramWireScene = {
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

const baseRequest: GeneralImageModelRequest = {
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

async function startService(reply: GeneralImageProposal) {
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
  const propose = vi.fn<GeneralImageWorkerBackend['propose']>(async turn => generalImageTestTurn(turn, reply));
  service = createGeneralImageWorkerService({
    origin,
    port,
    token,
    backend: {
      status: async () => candidateFixtureStatus,
      propose,
      imageEdit: vi.fn(),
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

describe('worker HTTP LayerProgram contract', () => {
  it('advertises the LayerProgram feature header on /v1/status and admits valid layer-program-plan replies', async () => {
    const validPlan: GeneralImageLayerProgramPlanReply = {
      kind: 'layer-program-plan',
      intent: [
        { id: 'int-1', say: 'Remove the corner badge cleanly.', layerId: 'l-badge' },
        { id: 'int-2', say: 'Center the locker in a square frame.', layerId: 'reframe' },
      ],
      queries: [],
      pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 3 }, protect: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: { kind: 'frame', width: 1000, height: 1000, square: true, margin: 0.08, marginPixels: null, subject: { pick: 1 }, padding: [255, 255, 255] },
      post: [],
      summary: 'Remove the corner badge and center the locker.',
    };
    const { baseUrl } = await startService(validPlan);

    const statusRes = await fetch(`${baseUrl}/v1/status`, {
      headers: { Authorization: `Bearer ${token}`, Origin: origin },
    });
    expect(statusRes.status).toBe(200);
    expect(statusRes.headers.get(GENERAL_IMAGE_LAYER_PROGRAM_HEADER)).toBe(GENERAL_IMAGE_LAYER_PROGRAM_FEATURE);
    expect(statusRes.headers.get('Access-Control-Expose-Headers')).toContain(GENERAL_IMAGE_LAYER_PROGRAM_HEADER);

    const turnRes = await fetch(`${baseUrl}/v1/turn`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(baseRequest),
    });
    expect(turnRes.status).toBe(200);
    const body = await turnRes.json() as { proposal: GeneralImageLayerProgramPlanReply };
    expect(body.proposal.kind).toBe('layer-program-plan');
    expect(body.proposal.pre).toHaveLength(1);
    expect(body.proposal.reframe?.kind).toBe('frame');
  });

  it('declines retired continuation routes before reading a body or contacting a model', async () => {
    const { baseUrl, propose } = await startService({ kind: 'finish', outcome: 'unsupported', summary: 'Unused.', unmet: [] });
    for (const endpoint of [
      'native-adjustment/attest-base', 'native-adjustment/consume-base',
      'repair-input/activate', 'repair-input/local-activate', 'working-input/activate',
    ]) {
      const response = await fetch(`${baseUrl}/v1/${endpoint}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Origin: origin, 'Content-Type': 'application/json' },
        body: 'deliberately-invalid-json',
      });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ code: 'not-found' });
    }
    expect(propose).not.toHaveBeenCalled();
  });

  it('refuses the retired operation-scene planner input before model dispatch', async () => {
    const { baseUrl, propose } = await startService({ kind: 'finish', outcome: 'unsupported', summary: 'Unused.', unmet: [] });
    const { native, working, subject, tilt, corners, logoReference, upscale } = scene;
    const response = await fetch(`${baseUrl}/v1/turn`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...baseRequest, layerProgram: undefined,
        operationScene: { native, working, subject, tilt, corners, logoReference, upscale, backdrop: 'plain' },
      }),
    });
    expect(response.status).toBe(410);
    expect(await response.json()).toEqual({ code: 'operation-plan-retired' });
    expect(propose).not.toHaveBeenCalled();
  });

  it('rejects a generative Source over HTTP when imageServicesAllowed is false', async () => {
    const genPlan: GeneralImageLayerProgramPlanReply = {
      kind: 'layer-program-plan',
      intent: [{ id: 'int-1', say: 'Paint over the badge.', layerId: 'l-gen' }],
      queries: [],
      pre: [{ id: 'l-gen', kind: 'patch', where: { pick: 3 }, source: { generative: { prompt: 'White corner', refs: [] } }, detail: 'none' }],
      reframe: null,
      post: [],
      summary: 'Generative edit.',
    };
    const { baseUrl } = await startService(genPlan);

    const turnRes = await fetch(`${baseUrl}/v1/turn`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(baseRequest),
    });
    expect(turnRes.status).toBe(422);
    const errBody = await turnRes.json() as { code?: string; reason?: string };
    expect(errBody.code).toBe('model-turn-refused');
    expect(errBody.reason).toBe('invalid-proposal');
  });
});
