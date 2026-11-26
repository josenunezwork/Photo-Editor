import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { rankCrops } from '@/lib/automation/generalImage/criticCoverageKernel';
import {
  GENERAL_IMAGE_LAYER_PROGRAM_FEATURE,
  GENERAL_IMAGE_LAYER_PROGRAM_HEADER,
  type GeneralImageLayerProgramPlanReply,
  type LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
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

async function startService(
  reply: GeneralImageProposal | GeneralImageWorkerBackend['propose'],
  imageBackend?: Pick<GeneralImageWorkerBackend, 'imageEdit' | 'status'>,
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

function connect(baseUrl: string) {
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

describe('worker HTTP LayerProgram contract', () => {
  it.each([false, true])('checks framed post layers in the output grid (protected person: %s)', async protectPerson => {
    const { baseUrl } = await startService(async turn => {
      if (turn.layerProgram?.mode === 'review') {
        return generalImageTestTurn(turn, { kind: 'layer-program-review', findings: [], summary: 'Reviewed.' });
      }
      if (turn.layerProgram?.mode === 'repair') {
        return generalImageTestTurn(turn, {
          kind: 'layer-program-cannot-meet', layerId: null, reason: 'The person must stay unchanged.',
          deliverBestDraft: false, summary: 'Could not protect the person.',
        });
      }
      return generalImageTestTurn(turn, {
        kind: 'layer-program-plan',
        intent: [
          { id: 'int-1', say: 'Darken the selected part.', layerId: 'tone' },
          { id: 'int-2', say: 'Frame the photograph.', layerId: 'reframe' },
          { id: 'int-3', say: 'Colour the selected part.', layerId: 'colour' },
        ],
        queries: [],
        pre: [{ id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: -0.3 } } }],
        reframe: { kind: 'frame', width: 96, height: 64, square: false, margin: 0, marginPixels: null, padding: 'auto' },
        post: [{ id: 'colour', kind: 'patch', where: { pick: 2 }, source: { fill: [80, 170, 90] }, detail: 'none' }],
        summary: 'Adjust and frame the photo.',
      });
    });
    const size = { width: 64, height: 64 };
    const box = (x: number, width: number) => {
      const mask = new Uint8Array(64 * 64);
      for (let y = 16; y < 40; y += 1) mask.fill(255, y * 64 + x, y * 64 + x + width);
      return mask;
    };
    const pre = box(4, 8), post = box(20, 22), person = box(25, 3);
    const permission = box(0, 32);
    const rank = vi.fn(rankCrops);
    const controller = createGeneralImageTaskController(connect(baseUrl), { capture: vi.fn(), publish: vi.fn() }, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            ...scene, native: size, working: size, subject: { x: 4, y: 16, width: 38, height: 24 }, corners: [], backdrop: 'uncertain',
            parts: [
              { pick: 1, id: 'left', kind: 'product', label: 'Left', box: { left: 625, right: 1875, top: 2500, bottom: 6250 }, reliable: true },
              { pick: 2, id: 'centre', kind: 'product', label: 'Centre', box: { left: 3125, right: 6563, top: 2500, bottom: 6250 }, reliable: true },
            ],
          },
          atlas: {
            workingSize: size, nativeSize: size, listPicks: () => [1, 2], listParts: () => ['left', 'centre'],
            isReliable: () => true, getMask: ref => ('pick' in ref ? ref.pick === 1 : ref.part === 'left') ? pre : post,
          },
        }),
        rankCrops: rank,
        ...(protectPerson ? { personMask: person } : {}),
      },
    });
    try {
      const source = encodeGeneralImagePixels(64, 64, new Uint8Array(64 * 64 * 4).fill(255))!;
      const rgba = Uint8Array.from({ length: 64 * 64 * 4 }, (_, i) => permission[i >>> 2]!);
      await controller.start({
        goal: 'Darken the left area, widen the frame, and colour the centre.',
        assets: [{ id: 'source', name: 'Source', role: 'source', ...source },
          { id: 'mask', name: 'Selection', role: 'mask', ...encodeGeneralImagePixels(64, 64, rgba)! }],
        binding: { documentId: 'doc', revision: 1, generation: 1 }, areaOrigin: 'person',
        sourceKey: 'source-key', sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
      });
      const snapshot = controller.getSnapshot();
      if (protectPerson) {
        expect(snapshot.candidates).toHaveLength(0);
        expect(snapshot.layerProgramVerdict?.doubts).toEqual(expect.arrayContaining([
          expect.objectContaining({ layerId: 'colour', primitive: 'protected-detail', gating: true }),
        ]));
      } else {
        expect(snapshot.phase, snapshot.summary || snapshot.error || '').toBe('ready');
        const after = decodeGeneralImagePixels(snapshot.candidates.at(-1)!.pixels)!;
        const pixel = (x: number) => [...after.subarray((22 * 96 + x) * 4, (22 * 96 + x) * 4 + 4)];
        expect(pixel(24)).not.toEqual([255, 255, 255, 255]);
        expect(pixel(40)).toEqual([80, 170, 90, 255]);
        expect(pixel(50)).toEqual([255, 255, 255, 255]);
        expect(rank.mock.calls.map(([before, after, mattes]) =>
          [before.width, after.width, mattes.map(m => m.layerId)])).toEqual([[64, 64, ['tone']], [96, 96, ['colour']]]);
      }
    } finally {
      controller.dispose();
      vi.unstubAllGlobals();
    }
  });
  it('makes a local repair after the only paid image slot has settled', async () => {
    let pick = 1;
    const imageEdit = vi.fn<GeneralImageWorkerBackend['imageEdit']>(async req => {
      const pixels = decodeGeneralImagePixels(req.source)!;
      for (let y = 20; y < 44; y += 1) {
        for (let x = 20; x < 44; x += 1) pixels.set([180, 170, 160, 255], (y * 64 + x) * 4);
      }
      return {
        pixels: encodeGeneralImagePixels(req.source.width, req.source.height, pixels)!,
        summary: 'Recorded image reply.',
        measurements: {},
        chargedMicros: req.maxCostMicros,
        reservedMicros: req.maxCostMicros,
        costStatus: 'upper-bound',
      };
    });
    const { baseUrl, propose } = await startService(async turn => {
      const context = turn.layerProgram!;
      if (context.mode === 'plan') {
        expect(turn.imageServicesAllowed).toBe(true);
        pick = context.scene.parts[0]!.pick!;
        return generalImageTestTurn(turn, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Replace the mark cleanly.', layerId: 'paint' }],
          queries: [],
          pre: [{ id: 'paint', kind: 'patch', where: { pick }, source: { generative: { prompt: 'Remove the mark', refs: [] } }, detail: 'none' }],
          reframe: null, post: [], summary: 'Remove the mark.',
        });
      }
      if (context.mode === 'repair') {
        expect(turn.imageServicesAllowed).toBe(false);
        expect(context.refusedRungs).toContain('source:generative');
        return generalImageTestTurn(turn, {
          kind: 'layer-program-repair', targetLayerId: 'paint', queries: [],
          replacementLayers: [{ id: 'paint', kind: 'adjust', where: { pick }, node: { type: 'exposure', params: { exposure: -0.25 } } }],
          reframe: null, summary: 'Use a local adjustment.',
        });
      }
      const generated = imageEdit.mock.calls.length === 1 && !propose.mock.calls.some(([r]) => r.layerProgram?.mode === 'repair');
      return generalImageTestTurn(turn, {
        kind: 'layer-program-review',
        findings: generated ? [{
          layerId: 'paint', primitive: 'surface', about: 'what', result: 'fail', box: null,
          preExisting: false, matchesControl: false, note: 'The generated texture has a visible artefact.',
        }] : [], summary: 'Reviewed.',
      });
    }, {
      imageEdit,
      status: async () => ({
        ...candidateFixtureStatus,
        imageService: { provider: 'openai', model: 'gpt-image-1', executionRevision: 'fixture', maxCostMicrosPerCall: 500_000 },
      }),
    });
    const controller = createGeneralImageTaskController(connect(baseUrl), { capture: vi.fn(), publish: vi.fn() });
    try {
      const source = encodeGeneralImagePixels(64, 64, new Uint8Array(64 * 64 * 4).fill(255))!;
      const mask = new Uint8Array(64 * 64 * 4);
      for (let y = 12; y < 52; y += 1) mask.fill(255, (y * 64 + 12) * 4, (y * 64 + 52) * 4);
      await controller.start({
        goal: 'Replace the mark cleanly.',
        assets: [{ id: 'source', name: 'Source', role: 'source', ...source },
          { id: 'mask', name: 'Selection', role: 'mask', ...encodeGeneralImagePixels(64, 64, mask)! }],
        binding: { documentId: 'doc', revision: 1, generation: 1 }, areaOrigin: 'person',
        sourceKey: 'source-key', sharePreviews: true, maxImageCostMicros: 1_000_000, maxModelCostMicros: 400_000,
      });
      expect(imageEdit).toHaveBeenCalledTimes(1);
      expect(propose.mock.calls.map(([turn]) => turn.layerProgram?.mode)).toContain('repair');
      const { phase, imageCostMicros, error, summary } = controller.getSnapshot();
      expect({ phase, imageCostMicros }, JSON.stringify({
        error, summary,
        turns: propose.mock.calls.map(([turn]) => ({
          mode: turn.layerProgram?.mode, repair: turn.layerProgram?.repair, refused: turn.layerProgram?.refusedRungs,
        })),
      })).toEqual({ phase: 'ready', imageCostMicros: 500_000 });
    } finally {
      controller.dispose();
      vi.unstubAllGlobals();
    }
  });
  it.each(['hold', 'each-candidate'] as const)('leaves a draft keepable while paused before review via %s', async pace => {
    let request: ReturnType<typeof createGeneralImageTaskController> | undefined;
    const { baseUrl, propose } = await startService(async turn => {
      if (turn.layerProgram?.mode === 'plan') {
        if (pace === 'hold') expect(request?.hold()).toBe(true);
        return generalImageTestTurn(turn, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Fill the corner.', layerId: 'paint' }],
          queries: [],
          pre: [{ id: 'paint', kind: 'patch', where: { pick: turn.layerProgram.scene.parts[0]!.pick! }, source: { fill: [0, 120, 100] }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Fill the corner.',
        });
      }
      return generalImageTestTurn(turn, { kind: 'layer-program-review', findings: [], summary: 'Done.' });
    });
    const publish = vi.fn();
    request = createGeneralImageTaskController(connect(baseUrl), { capture: vi.fn(), publish });
    try {
      if (pace === 'each-candidate') request.setPace(pace);
      const pixels = encodeGeneralImagePixels(64, 64, new Uint8Array(64 * 64 * 4).fill(255))!;
      const running = request.start({
        goal: 'Fill the corner.',
        assets: [{ id: 'source', name: 'Source', role: 'source', ...pixels }],
        binding: { documentId: 'doc', revision: 1, generation: 1 },
        sourceKey: 'source-key', sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
      });
      await vi.waitFor(() => expect(request?.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-critic' }));
      expect(request.getSnapshot().candidates).toHaveLength(1);
      expect(propose).toHaveBeenCalledTimes(1);
      expect(publish).not.toHaveBeenCalled();
      await request.resume();
      await running;
      expect(propose).toHaveBeenCalledTimes(2);
      expect(request.getSnapshot().phase).toBe('ready');
    } finally {
      request.dispose();
      vi.unstubAllGlobals();
    }
  });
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
