import { describe, expect, it } from 'vitest';
import {
  generalImageLayerProgramReplyAllowed,
  generalImageLayerProgramSchema,
  LAYER_PROGRAM_ADJUST_OPS,
  LAYER_PROGRAM_TONE_ADJUST_OPS,
  parseGeneralImageLayerProgramContext,
  parseGeneralImageLayerProgramReply,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from './layerProgramContract';
import { parseGeneralImageModelRequest, parseGeneralImageProposalForRole } from './protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from './types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';

const baseScene: LayerProgramWireScene = {
  native: { width: 1200, height: 900 },
  working: { width: 1200, height: 900 },
  backdrop: 'plain',
  subject: { x: 180, y: 120, width: 640, height: 680 },
  tilt: 1.4,
  corners: ['bottom-right'],
  logoReference: false,
  upscale: true,
  markRemoval: true,
  localSkills: 'qualified',
  localSkillSegmentation: true,
  semanticSegmentation: true,
  inpaintDonorAvailable: true,
  inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Blue locker', box: { left: 1500, top: 1333, right: 6833, bottom: 8889 }, reliable: true, surfaceKind: 'flat' },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Studio backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true, surfaceKind: 'flat' },
    { pick: 3, id: 'corner_bottom_right', kind: 'mark', label: 'Corner badge', box: { left: 7800, top: 8400, right: 9800, bottom: 9800 }, reliable: true },
  ],
};

const planContext: GeneralImageLayerProgramContext = {
  mode: 'plan',
  scene: baseScene,
  refusedRungs: [],
};

describe('layerProgramContract', () => {
  it('parses and admits a multi-layer plan with queries, adjust, patch, and reframe', () => {
    const reply = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan',
      intent: [
        { id: 'int-1', say: 'Remove the corner badge cleanly.', layerId: 'l-badge' },
        { id: 'int-2', say: 'Brighten the locker slightly.', layerId: 'l-tone' },
        { id: 'int-3', say: 'Center the locker in a square frame.', layerId: 'reframe' },
      ],
      queries: [
        { id: 'hardware', query: { kind: 'auto-hardware', inside: { pick: 1 } } },
      ],
      pre: [
        {
          id: 'l-badge',
          kind: 'patch',
          where: { pick: 3 },
          protect: { pick: 1 },
          source: { fill: 'match-ring' },
          detail: 'none',
        },
        {
          id: 'l-tone',
          kind: 'adjust',
          where: { pick: 1 },
          protect: { part: 'hardware' },
          node: { type: 'exposure', params: { exposure: 0.45 }, opacity: 1 },
        },
      ],
      reframe: {
        kind: 'frame',
        width: 1000,
        height: 1000,
        square: true,
        margin: 0.08,
        marginPixels: null,
        subject: { pick: 1 },
        padding: [255, 255, 255],
      },
      post: [],
      summary: 'Remove the corner badge, lift the locker exposure, and center it in a square frame.',
    });

    expect(reply).not.toBeNull();
    expect(reply && generalImageLayerProgramReplyAllowed(reply, planContext, false)).toBe(true);
    expect(reply && generalImageLayerProgramReplyAllowed(reply, undefined, false)).toBe(false);
  });

  it('rejects generative sources when imageServicesAllowed is false or generative is refused', () => {
    const genReply = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan',
      intent: [{ id: 'int-1', say: 'Generate realistic interior behind glass.', layerId: 'l-gen' }],
      queries: [],
      pre: [
        {
          id: 'l-gen',
          kind: 'patch',
          where: { pick: 1 },
          source: { generative: { prompt: 'Realistic dim locker interior', refs: [] } },
          detail: 'preserve-hf',
        },
      ],
      reframe: null,
      post: [],
      summary: 'Update the interior behind the glass.',
    });

    expect(genReply).not.toBeNull();
    expect(genReply && generalImageLayerProgramReplyAllowed(genReply, planContext, false)).toBe(false);
    expect(genReply && generalImageLayerProgramReplyAllowed(genReply, planContext, true)).toBe(true);
    expect(
      genReply && generalImageLayerProgramReplyAllowed(
        genReply,
        { ...planContext, refusedRungs: ['source:generative'] },
        true,
      ),
    ).toBe(false);
  });

  it('rejects unknown part references, unknown numbered picks, and refused sources', () => {
    const badPick = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan',
      intent: [{ id: 'int-1', say: 'Fill unknown pick.', layerId: 'l-1' }],
      queries: [],
      pre: [{ id: 'l-1', kind: 'patch', where: { pick: 9 }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: null,
      post: [],
      summary: 'Invalid pick.',
    });
    expect(badPick && generalImageLayerProgramReplyAllowed(badPick, planContext, false)).toBe(false);

    const badPart = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan',
      intent: [{ id: 'int-1', say: 'Fill unknown part.', layerId: 'l-1' }],
      queries: [],
      pre: [{ id: 'l-1', kind: 'patch', where: { part: 'phantom_door' }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: null,
      post: [],
      summary: 'Invalid part.',
    });
    expect(badPart && generalImageLayerProgramReplyAllowed(badPart, planContext, false)).toBe(false);

    const refusedInpaint = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan',
      intent: [{ id: 'int-1', say: 'Inpaint badge.', layerId: 'l-1' }],
      queries: [],
      pre: [{ id: 'l-1', kind: 'patch', where: { pick: 3 }, source: { inpaint: 'donor' }, detail: 'none' }],
      reframe: null,
      post: [],
      summary: 'Donor inpaint.',
    });
    expect(
      refusedInpaint && generalImageLayerProgramReplyAllowed(
        refusedInpaint,
        { ...planContext, refusedRungs: ['source:inpaint:donor'] },
        false,
      ),
    ).toBe(false);
  });

  it('narrows adjust ops to the tone subset when narrowAdjustSubset is enabled', () => {
    const clarityPlan = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan',
      intent: [{ id: 'int-1', say: 'Add clarity.', layerId: 'l-1' }],
      queries: [],
      pre: [
        {
          id: 'l-1',
          kind: 'adjust',
          where: { pick: 1 },
          node: { type: 'clarity', params: { amount: 0.25, radius: 12 } },
        },
      ],
      reframe: null,
      post: [],
      summary: 'Increase clarity.',
    });
    expect(clarityPlan && generalImageLayerProgramReplyAllowed(clarityPlan, planContext, false)).toBe(true);
    expect(clarityPlan && generalImageLayerProgramReplyAllowed(clarityPlan, { ...planContext, narrowAdjustSubset: true }, false)).toBe(false);
    expect(LAYER_PROGRAM_ADJUST_OPS.length).toBeGreaterThan(LAYER_PROGRAM_TONE_ADJUST_OPS.length);
  });

  it('round-trips LayerProgram context through parseGeneralImageModelRequest and parseGeneralImageProposalForRole', () => {
    const request: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'lp-task-1',
      intentEpoch: 0,
      role: 'planner',
      goal: 'Remove the corner badge.',
      routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
      routing: { route: 'routine', reason: 'routine' },
      shareEvidence: false,
      planAllowed: false,
      imageServicesAllowed: false,
      maxImageCostMicros: 0,
      maxModelCostMicros: 100_000,
      previousProgram: null,
      feedback: '',
      userDirections: [],
      journal: [],
      observations: [],
      step: 1,
      requirements: [{ id: 'req-1', text: 'Remove the corner badge.', status: 'open' }],
      remainingInspections: 0,
      remainingExperiments: 4,
      assets: [{ id: 'source', role: 'source', name: 'Photo', width: 1200, height: 900 }],
      previews: [],
      layerProgram: planContext,
    };
    const parsedReq = parseGeneralImageModelRequest(request);
    expect(parsedReq?.layerProgram?.mode).toBe('plan');
    expect(parseGeneralImageLayerProgramContext(planContext)?.scene.parts).toHaveLength(3);

    const parsedProposal = parseGeneralImageProposalForRole({
      kind: 'layer-program-cannot-meet',
      layerId: null,
      reason: 'No matching target exists.',
      deliverBestDraft: false,
      summary: 'Cannot meet request.',
    }, 'planner');
    expect(parsedProposal?.kind).toBe('layer-program-cannot-meet');
    expect(parseGeneralImageProposalForRole(parsedProposal, 'critic')).toBeNull();
  });

  it('builds a finite non-cyclic JSON schema for all five LayerProgram modes (including review)', () => {
    for (const mode of ['plan', 'point', 'repair', 'diff', 'review'] as const) {
      const ctx: GeneralImageLayerProgramContext = mode === 'plan'
        ? planContext
        : mode === 'review'
          ? {
              mode: 'review',
              scene: baseScene,
              refusedRungs: [],
              review: { instructions: 'Inspect before/after pairs.', allowedLayerIds: ['l-1'] },
            }
          : mode === 'point'
          ? {
              mode: 'point',
              scene: baseScene,
              refusedRungs: [],
              point: {
                queryId: 'sticker',
                query: { kind: 'find', noun: 'sticker', count: 'one' },
                candidatePicks: [{ pick: 3, label: 'Corner badge', box: { left: 7800, top: 8400, right: 9800, bottom: 9800 } }],
              },
            }
          : {
              mode,
              scene: baseScene,
              refusedRungs: [],
              currentProgram: {
                programId: 'prog-1',
                sourceSha256: 'a'.repeat(64),
                steerEpoch: 0,
                intent: [{ id: 'i-1', say: 'Remove badge.', layerId: 'l-1' }],
                queries: [],
                pre: [{ id: 'l-1', kind: 'patch', where: { pick: 3 }, source: { fill: 'match-ring' }, detail: 'none' }],
                reframe: null,
                post: [],
                attempts: [],
              },
              ...(mode === 'repair'
                ? {
                    repair: {
                      targetLayerId: 'l-1',
                      doubt: { layerId: 'l-1', primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Faint halo.' },
                      triedRungs: ['host:adjust-matte'],
                      frozenLayerIds: [],
                      replayLayerIds: [],
                    },
                  }
                : { steer: { direction: 'Make it brighter', steerEpoch: 1 } }),
            };
      const schema = generalImageLayerProgramSchema(ctx, false);
      const serialized = JSON.stringify(schema);
      expect(serialized).not.toContain('$ref');
      expect(serialized.length).toBeGreaterThan(200);
      // Must stay well below agyCliProtocol MAX_SCHEMA_BYTES (65,536) even with every capability enabled.
      expect(Buffer.byteLength(serialized)).toBeLessThan(48_000);
    }

    const reviewCtx: GeneralImageLayerProgramContext = {
      mode: 'review',
      scene: baseScene,
      refusedRungs: [],
      review: { instructions: 'Inspect pairs.', allowedLayerIds: ['l-1'] },
    };
    const okReview = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-review',
      findings: [{
        layerId: 'l-1',
        primitive: 'surface',
        about: 'what',
        result: 'pass',
        box: null,
        preExisting: false,
        matchesControl: false,
        note: 'Clean.',
      }],
      summary: 'Clean draft.',
    });
    expect(okReview && generalImageLayerProgramReplyAllowed(okReview, reviewCtx, false)).toBe(true);
    const badReview = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-review',
      findings: [{
        layerId: 'l-invented',
        primitive: 'surface',
        about: 'what',
        result: 'fail',
        box: null,
        preExisting: false,
        matchesControl: false,
        note: 'Bad.',
      }],
      summary: 'Bad.',
    });
    expect(badReview && generalImageLayerProgramReplyAllowed(badReview, reviewCtx, false)).toBe(false);
  });

  it('parses startingProgram on mode=plan, admits layer-program-diff against it, and stays under the 48 KiB schema cap', () => {
    const startingProgram = {
      programId: 'lp-mem-1',
      sourceSha256: 'b'.repeat(64),
      intent: [{ id: 'i-1', say: 'Remove the corner badge.', layerId: 'l-badge' }],
      queries: [],
      pre: [{ id: 'l-badge', kind: 'patch' as const, where: { pick: 3 }, protect: { pick: 1 }, source: { fill: 'match-ring' as const }, detail: 'none' as const }],
      reframe: null,
      post: [],
      attempts: [],
      steerEpoch: 0,
    };
    const planWithMemory: GeneralImageLayerProgramContext = {
      mode: 'plan',
      scene: baseScene,
      refusedRungs: [],
      startingProgram,
      startingProgramInfo: {
        templateId: 'mem-cleanup',
        name: 'Corner Cleanup',
        summary: 'Remove corner badge cleanly.',
        matchScore: 0.78,
        matchedRoles: ['subject', 'backdrop', 'corner-marks'],
      },
    };
    const parsedCtx = parseGeneralImageLayerProgramContext(planWithMemory);
    expect(parsedCtx?.startingProgram?.programId).toBe('lp-mem-1');
    expect(parsedCtx?.startingProgramInfo?.templateId).toBe('mem-cleanup');

    const schema = generalImageLayerProgramSchema(planWithMemory, false);
    const serialized = JSON.stringify(schema);
    expect(serialized).not.toContain('$ref');
    expect(Buffer.byteLength(serialized)).toBeLessThan(48_000);

    const diffReply = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-diff',
      intent: [{ id: 'i-2', say: 'Brighten the product.', layerId: 'l-tone' }],
      queries: [],
      removeLayerIds: [],
      upsertPre: [
        { id: 'l-tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.25 }, opacity: 1 } },
      ],
      reframe: null,
      keepReframe: true,
      upsertPost: [],
      summary: 'Reuse badge cleanup and brighten the product.',
    });
    expect(diffReply).not.toBeNull();
    expect(diffReply && generalImageLayerProgramReplyAllowed(diffReply, planWithMemory, false)).toBe(true);
    // Without startingProgram, layer-program-diff is NOT allowed during mode=plan.
    expect(diffReply && generalImageLayerProgramReplyAllowed(diffReply, planContext, false)).toBe(false);
  });
});
