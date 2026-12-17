import { describe, expect, it, vi } from 'vitest';
import { validateGeneralImageModelProposal } from './modelContract';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GENERAL_IMAGE_LAYER_PROGRAM_FEATURE, GENERAL_IMAGE_LAYER_PROGRAM_HEADER, GENERAL_IMAGE_REPAIR_FINDINGS_FEATURE, GENERAL_IMAGE_REPAIR_FINDINGS_HEADER, type GeneralImageLayerProgramPlanReply } from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE } from '@/lib/automation/generalImage/approvedReferences';
import type { Layer } from '@/lib/automation/generalImage/layerProgramTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { type GeneralImageWorkerBackend } from './service';
import { origin, token, scene, baseRequest, startService, connect } from './service.layerProgram.process.fixture';

describe('worker HTTP LayerProgram contract', () => {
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
        ...(context.review?.deltaReview ? {
          resolutions: context.review.deltaReview.openFindings.map(finding => ({ findingId: finding.findingId, status: 'resolved' as const })),
        } : {}),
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
        goal: 'Use the image model to replace the mark cleanly.',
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
    const request = createGeneralImageTaskController(connect(baseUrl), { capture: vi.fn(), publish });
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

  it('starts a correction with one paid image slot even when Start declared an extra call slot', async () => {
    const { baseUrl } = await startService(async turn => {
      const lp = turn.layerProgram!;
      const layer: Layer = {
        id: 'tone', kind: 'adjust', where: { pick: lp.scene.parts[0]!.pick! },
        node: { type: 'exposure', params: { exposure: lp.mode === 'diff' ? -0.4 : -0.2 } },
      };
      const intent = [{ id: 'int-tone', say: 'Darken the photo.', layerId: layer.id }];
      return generalImageTestTurn(turn, lp.mode === 'diff'
        ? { kind: 'layer-program-diff', intent, queries: [], removeLayerIds: [], keepReframe: true,
            reframe: null, upsertPre: [layer], upsertPost: [], summary: 'Adjusted.' }
        : { kind: 'layer-program-plan', intent, queries: [], pre: [layer], reframe: null, post: [], summary: 'Adjusted.' });
    });
    // A default controller: the turn declares the graphic print's retry because it carries a graphic approved for sending.
    const controller = createGeneralImageTaskController(connect(baseUrl), { capture: vi.fn(), publish: vi.fn() });
    try {
      const pixels = encodeGeneralImagePixels(64, 64, new Uint8Array(64 * 64 * 4).fill(255))!;
      const graphic = encodeGeneralImagePixels(8, 8, new Uint8Array(8 * 8 * 4).fill(200))!;
      await controller.start({
        goal: 'Darken the photo.',
        assets: [{ id: 'source', name: 'Source', role: 'source', ...pixels }, { id: 'graphic-1', name: 'logo.png', role: 'reference', ...graphic }],
        approvedImageReferences: [{ assetId: 'graphic-1', purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, disclosed: true }],
        binding: { documentId: 'doc', revision: 1, generation: 1 },
        // The extra slot is planned only when the allowance covers the $0.50 first call and the $0.20 regional slot.
        sourceKey: 'source-key', sharePreviews: false, maxImageCostMicros: 1_000_000, maxModelCostMicros: 400_000,
      });
      expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', pendingPaidTurn: { remainingImages: 2 } });
      await controller.correct('Use a more subdued exposure.');
      expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', intentRevision: 1, pendingPaidTurn: { remainingImages: 1 } });
    } finally {
      controller.dispose();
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
    expect(statusRes.headers.get(GENERAL_IMAGE_REPAIR_FINDINGS_HEADER)).toBe(GENERAL_IMAGE_REPAIR_FINDINGS_FEATURE);
    expect(statusRes.headers.get('Access-Control-Expose-Headers')).toContain(GENERAL_IMAGE_REPAIR_FINDINGS_HEADER);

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
      'region', 'region-chain', 'image-variants', 'image-variants/select', 'image-variants/finish', 'image-variants/revoke',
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

  it('retains recovered proposal diagnostics in a successful HTTP receipt', async () => {
    const diagnostic = { path: 'proposal.reframe.expand', reason: 'invalid-value' } as const;
    const { baseUrl, propose } = await startService(async request => {
      const result = generalImageTestTurn(request, { kind: 'layer-program-plan', queries: [], pre: [], post: [],
        intent: [{ id: 'frame', layerId: 'reframe', say: 'Frame the product.' }], summary: 'Frame the product.',
        reframe: { kind: 'frame', width: 800, height: 800, square: true, margin: 0.1, marginPixels: null, padding: 'auto' } });
      return { ...result, receipt: { ...result.receipt, proposalDiagnostics: [diagnostic] } };
    });
    const response = await fetch(`${baseUrl}/v1/turn`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(baseRequest),
    });
    expect(propose).toHaveBeenCalledOnce();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ receipt: { proposalDiagnostics: [diagnostic] } });
  });

  it('returns a field-only diagnostic when the planner rejects a malformed frame', async () => {
    const { baseUrl, propose } = await startService(async request => {
      validateGeneralImageModelProposal({ proposal: {
        kind: 'layer-program-plan', queries: [], pre: [], post: [], summary: 'Frame.',
        intent: [{ id: 'frame', layerId: 'reframe', say: 'Frame.' }],
        reframe: { kind: 'frame', width: 0, height: 0, square: true,
          margin: 'PRIVATE', marginPixels: null, padding: 'auto' },
      } }, request);
      throw new Error('Invalid proposal was accepted.');
    });
    const response = await fetch(`${baseUrl}/v1/turn`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(baseRequest),
    });
    expect(propose).toHaveBeenCalledOnce();
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body).toMatchObject({ reason: 'invalid-proposal', diagnostic: { path: 'proposal.reframe.margin', reason: 'invalid-value' } });
    expect(JSON.stringify(body)).not.toContain('PRIVATE');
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
