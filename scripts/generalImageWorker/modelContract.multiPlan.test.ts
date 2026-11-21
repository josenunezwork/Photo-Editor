import { describe, expect, it } from 'vitest';
import Ajv from 'ajv';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  GENERAL_IMAGE_BATCH_REVIEW_SCHEMA,
  GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID,
  GENERAL_IMAGE_MULTI_PLAN_SCHEMA,
} from '@/lib/automation/generalImage/multiPlanTypes';
import type { GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { admitCodexStream, projectCodexRequest } from './codexCliProtocol';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';

function pngDataUrl(width: number, height: number, rgb: readonly [number, number, number]): string {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0];
    data[i + 1] = rgb[1];
    data[i + 2] = rgb[2];
    data[i + 3] = 255;
  }
  const png = encodeRgba8Png({ width, height, data });
  return `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
}

const SOURCE_URL = pngDataUrl(512, 384, [40, 40, 40]);
const CAND_A_URL = pngDataUrl(512, 384, [180, 50, 50]);
const CAND_B_URL = pngDataUrl(512, 384, [50, 180, 60]);
const CAND_C_URL = pngDataUrl(512, 384, [50, 70, 200]);

const FLOOR_REGION: GeneralImageRegionReference = {
  id: 'region_2_4', taskId: 'task-hard-1', intentEpoch: 0, sourceAssetId: 'source',
  sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64), width: 1024, height: 768,
  version: 1, bounds: { x: 200, y: 380, width: 800, height: 380 }, coverage: 0.15,
  provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64),
  score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null,
};

function makePlannerRequest(overrides: Partial<GeneralImageModelRequest> = {}): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId: 'task-hard-1',
    intentEpoch: 0,
    role: 'planner',
    routingPolicyId: 'a'.repeat(64),
    routing: { route: 'routine', reason: 'routine' },
    maxModelCostMicros: 500_000,
    planAllowed: true,
    goal: 'Make what you see through the locker glass look real with natural depth.',
    assets: [
      { id: 'source', name: 'Source', role: 'source', width: 1024, height: 768 },
      { id: 'mask', name: 'Mask', role: 'mask', width: 1024, height: 768 },
    ],
    journal: [],
    previews: [{ assetId: 'source', role: 'source', dataUrl: SOURCE_URL, width: 512, height: 384 }],
    feedback: '',
    previousProgram: null,
    shareEvidence: true,
    remainingExperiments: 10,
    remainingInspections: 4,
    observations: [],
    userDirections: [],
    imageServicesAllowed: true,
    imageService: { provider: 'openai', model: 'gpt-image-1.5', maxCostMicrosPerCall: 50_000, executionRevision: 'openai-v1' },
    maxImageCostMicros: 200_000,
    requirements: [
      { id: 'req-1', text: 'Make interiors behind the glass look realistically recessed.' },
      { id: 'req-2', text: 'Keep frames and hardware unchanged.' },
    ],
    step: 1,
    ...overrides,
  };
}

function makeBatchCriticRequest(overrides: Partial<GeneralImageModelRequest> = {}): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId: 'task-hard-1',
    intentEpoch: 0,
    role: 'critic',
    routingPolicyId: 'a'.repeat(64),
    routing: { route: 'critic', reason: 'critic' },
    maxModelCostMicros: 500_000,
    planAllowed: false,
    goal: 'Make what you see through the locker glass look real with natural depth.',
    assets: [{ id: 'source', name: 'Source', role: 'source', width: 1024, height: 768 }],
    journal: [],
    previews: [
      { assetId: 'source', role: 'source', dataUrl: SOURCE_URL, width: 512, height: 384 },
      { assetId: 'candidate-1', role: 'candidate', dataUrl: CAND_A_URL, width: 512, height: 384 },
      { assetId: 'candidate-2', role: 'candidate', dataUrl: CAND_B_URL, width: 512, height: 384 },
      { assetId: 'candidate-3', role: 'candidate', dataUrl: CAND_C_URL, width: 512, height: 384 },
    ],
    feedback: 'Review all 3 plans together.',
    previousProgram: null,
    shareEvidence: true,
    remainingExperiments: 8,
    remainingInspections: 2,
    observations: [],
    userDirections: [],
    imageServicesAllowed: false,
    maxImageCostMicros: 200_000,
    requirements: [
      { id: 'req-1', text: 'Make interiors behind the glass look realistically recessed.' },
      { id: 'req-2', text: 'Keep frames and hardware unchanged.' },
    ],
    step: 1,
    batchReview: {
      version: GENERAL_IMAGE_BATCH_REVIEW_SCHEMA,
      maxCropCandidates: 2,
      candidates: [
        { label: 'A', candidateId: 'candidate-1', strategy: 'glass-recess', base: 'source', helpers: ['glass_recess'], changedPixels: 5000, meanAbsoluteDelta: 12, maxOutsideMaskDelta: 0, gateSummary: 'PASS' },
        { label: 'B', candidateId: 'candidate-2', strategy: 'harmonize', base: 'source', helpers: ['harmonize_subject_to_scene'], changedPixels: 4500, meanAbsoluteDelta: 9, maxOutsideMaskDelta: 0, gateSummary: 'PASS' },
        { label: 'C', candidateId: 'candidate-3', strategy: 'image-edit', base: 'source', helpers: [], changedPixels: 6100, meanAbsoluteDelta: 18, maxOutsideMaskDelta: 0, gateSummary: 'PASS' },
      ],
    },
    ...overrides,
  };
}

describe('modelContract multi-plan and batch-review contracts', () => {
  it('offers and admits a source-region Sol batch with a separate read-only locker mask', () => {
    const request = makePlannerRequest({
      goal: 'The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor, light that matches the warehouse.',
      assets: makePlannerRequest().assets.filter(asset => asset.role === 'source'),
      regions: [FLOOR_REGION, { ...FLOOR_REGION, id: 'region_1_1', coverage: 0.48 }],
      remainingExperiments: 2,
      multiPlan: {
        version: GENERAL_IMAGE_MULTI_PLAN_SCHEMA, trigger: 'hard-intent', minPlans: 2, maxPlans: 3,
        maxPaidImageBranches: 0, maxConcurrentOnDevice: 3,
      },
    });
    bindGeneralImagePythonToolContext(
      request,
      qualifiedGeneralImagePythonTools({ imageId: `sha256:${'a'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION }),
      () => true,
    );
    const codex = projectCodexRequest(request);
    const schema = JSON.parse(codex.schemaText);
    const ajv = new Ajv();
    const plans = ([
      ['contact', 'Tight contact shadow', 'add_contact_shadow', ['region_1_1']],
      ['blend', 'Match lighting', 'harmonize_subject_to_scene', null],
    ] as const).map(([id, strategy, helper, maskRegionIds]) => ({
      id, strategy, base: 'source', helpers: [helper],
      action: { kind: 'experiment', program: `${helper}()`, explanation: strategy,
        targetRegionId: FLOOR_REGION.id, requirementIds: ['req-1'], maskRegionIds },
    }));
    const response = { proposal: { kind: 'multi-plan', explanation: 'Compare two local grounding approaches.', plans } };
    expect(codex.prompt).toContain('"targetRegionIds":["region_2_4","region_1_1"]');
    expect(codex.prompt).toContain('These extra masks never enlarge the edit footprint.');
    expect(codex.prompt).toContain('Respect any original task edit mask, including where it excludes part of the seam');
    expect(codex.prompt).toContain('derive a bounded target that includes the subject and its contact seam before comparing edits');
    expect(codex.prompt).toContain('dilate the union enough to include the verified gap before using it as targetRegionId');
    expect(codex.prompt).toContain('the floor in scene_mask and nearby people in protect_mask');
    expect(codex.prompt).toContain('Keep the fitted base in every branch');
    expect(codex.prompt).toContain('For a different lighting technique, call it with strength=0 to fit the base');
    expect(codex.prompt).toContain('lit["subjectMatte"] as subject_matte');
    expect(codex.prompt).toContain('Use the admitted branch write mask as edit_mask');
    expect(codex.prompt).toContain('Leave softness_px and fill_floor_holes_px unset for a wide standing object');
    expect(codex.prompt).toContain('only in a narrow strip along the source-confirmed exterior');
    expect(codex.prompt).toContain('resegment the exterior with foreground and background points');
    expect(codex.prompt).toContain('For single experiments only: An experiment may also set maskRegionIds');
    expect(ajv.validate(schema, response)).toBe(true);
    const finalMessage = JSON.stringify(response);
    const stdout = [
      { type: 'thread.started', thread_id: 'fixture' },
      { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'agent_message', text: finalMessage } },
      { type: 'turn.completed', usage: { input_tokens: 100, output_tokens: 100 } },
    ].map(event => JSON.stringify(event)).join('\n');
    expect(admitCodexStream(Buffer.from(stdout), Buffer.from(finalMessage), request)).toMatchObject({
      error: null, proposal: { kind: 'multi-plan', plans: [
        { action: { targetRegionId: FLOOR_REGION.id, maskRegionIds: ['region_1_1'] } },
        { action: { targetRegionId: FLOOR_REGION.id } },
      ] },
    });
    const withChangedFirstBranch = (action: Record<string, unknown>) => ({ proposal: {
      ...response.proposal, plans: [{ ...plans[0]!, action: { ...plans[0]!.action, ...action } }, plans[1]!],
    } });
    const noTarget = withChangedFirstBranch({ targetRegionId: null });
    expect(ajv.validate(schema, noTarget)).toBe(false);
    expect(() => validateGeneralImageModelProposal(noTarget, request)).toThrow(expect.objectContaining({ detail: expect.stringContaining('cannot supply the edit footprint') }));
    const unknownMask = withChangedFirstBranch({ maskRegionIds: ['not-in-this-task'] });
    expect(ajv.validate(schema, unknownMask)).toBe(false);
    expect(() => validateGeneralImageModelProposal(unknownMask, request)).toThrow();
    expect(() => validateGeneralImageModelProposal({ proposal: plans[0]!.action }, request)).toThrow();
    const unavailable = { ...request, regions: [{ ...FLOOR_REGION, coverage: 0.95 }] };
    expect(projectCodexRequest(unavailable).schemaText).not.toContain('"multi-plan"');
    expect(() => validateGeneralImageModelProposal(response, unavailable)).toThrow(expect.objectContaining({ detail: expect.stringContaining('not allowed') }));
  });

  it('keeps stable cached prefix byte-identical when multiPlan context changes between turns', () => {
    const easy = prepareGeneralImageModelContract(makePlannerRequest());
    const branching = prepareGeneralImageModelContract(makePlannerRequest({
      multiPlan: {
        version: GENERAL_IMAGE_MULTI_PLAN_SCHEMA,
        trigger: 'hard-intent',
        minPlans: 2,
        maxPlans: 3,
        maxPaidImageBranches: 0,
        maxConcurrentOnDevice: 3,
      },
    }));
    const merging = prepareGeneralImageModelContract(makePlannerRequest({
      multiPlan: {
        version: GENERAL_IMAGE_MULTI_PLAN_SCHEMA,
        trigger: 'hard-intent',
        minPlans: 2,
        maxPlans: 3,
        maxPaidImageBranches: 0,
        maxConcurrentOnDevice: 3,
        complementaryMerge: {
          primaryCandidateId: 'candidate-1',
          donorCandidateId: 'candidate-2',
          primaryAssetId: 'previous-candidate',
          donorAssetId: GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID,
          primaryStrengths: ['met:req-1'],
          donorStrengths: ['met:req-2'],
          suggestedHelper: 'merge_candidate_regions',
        },
      },
    }));

    // Stable prefix (instructions + stable metadata + source preview) is byte-identical across all three turns.
    expect(branching.instructions).toBe(easy.instructions);
    expect(branching.metadata).toBe(easy.metadata);
    expect(merging.metadata).toBe(easy.metadata);
    expect(branching.previews[0]?.dataUrl).toBe(easy.previews[0]?.dataUrl);

    // Per-plan data and guidance live after the stable prefix in turnMetadata and turnGuidance.
    expect(easy.turnMetadata).not.toContain('multiPlan');
    expect(JSON.stringify(easy.schema)).not.toContain('multi-plan');
    expect(branching.turnMetadata).toContain('multiPlan');
    expect(branching.turnGuidance).toContain('Hard-task branching is active');
    expect(JSON.stringify(branching.schema)).toContain('multi-plan');
    expect(merging.turnGuidance).toContain('merge_candidate_regions');
    expect(merging.turnGuidance).toContain('donor-candidate');
  });

  it('validates K=3 distinct plans in one call and rejects near-duplicates or any paid branch', () => {
    const request = makePlannerRequest({
      multiPlan: {
        version: GENERAL_IMAGE_MULTI_PLAN_SCHEMA,
        trigger: 'hard-intent',
        minPlans: 2,
        maxPlans: 3,
        maxPaidImageBranches: 0,
        maxConcurrentOnDevice: 3,
      },
    });
    const valid = validateGeneralImageModelProposal({
      proposal: {
        kind: 'multi-plan',
        explanation: 'Run three distinct Python helpers.',
        plans: [
          {
            id: 'plan-a',
            strategy: 'glass-recess',
            base: 'source',
            helpers: ['glass_recess'],
            action: { kind: 'experiment', program: 'def edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)', explanation: 'Glass recess.', targetRegionId: null, requirementIds: ['req-1'] },
          },
          {
            id: 'plan-b',
            strategy: 'harmonize-interior',
            base: 'source',
            helpers: ['harmonize_subject_to_scene'],
            action: { kind: 'experiment', program: 'def edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'Harmonize.', targetRegionId: null, requirementIds: ['req-1'] },
          },
          {
            id: 'plan-c',
            strategy: 'contact-shadow',
            base: 'source',
            helpers: ['add_contact_shadow'],
            action: { kind: 'experiment', program: 'add_contact_shadow()', explanation: 'Ground the object.', targetRegionId: null, requirementIds: ['req-1'] },
          },
        ],
      },
    }, request);
    expect(valid.kind).toBe('multi-plan');
    if (valid.kind === 'multi-plan') expect(valid.plans).toHaveLength(3);

    // Reject near-duplicate (same base + same helpers).
    expect(() => validateGeneralImageModelProposal({
      proposal: {
        kind: 'multi-plan',
        explanation: 'Near duplicate.',
        plans: [
          {
            id: 'plan-a',
            strategy: 'glass-soft',
            base: 'source',
            helpers: ['glass_recess'],
            action: { kind: 'experiment', program: 'def edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0, depth=0.4)', explanation: 'Soft.', targetRegionId: null, requirementIds: ['req-1'] },
          },
          {
            id: 'plan-b',
            strategy: 'glass-strong',
            base: 'source',
            helpers: ['glass_recess'],
            action: { kind: 'experiment', program: 'def edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0, depth=0.8)', explanation: 'Strong.', targetRegionId: null, requirementIds: ['req-1'] },
          },
        ],
      },
    }, request)).toThrow(expect.objectContaining({ detail: expect.stringContaining('same-helpers-and-base') }));

    // Reject paid branch when maxPaidImageBranches is 0.
    const noPaidReq = makePlannerRequest({
      multiPlan: {
        version: GENERAL_IMAGE_MULTI_PLAN_SCHEMA,
        trigger: 'hard-intent',
        minPlans: 2,
        maxPlans: 3,
        maxPaidImageBranches: 0,
        maxConcurrentOnDevice: 3,
      },
    });
    expect(() => validateGeneralImageModelProposal({
      proposal: {
        kind: 'multi-plan',
        explanation: 'Unallowed paid branch.',
        plans: [
          {
            id: 'plan-a',
            strategy: 'glass-recess',
            base: 'source',
            helpers: ['glass_recess'],
            action: { kind: 'experiment', program: 'def edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)', explanation: 'Glass.', targetRegionId: null, requirementIds: ['req-1'] },
          },
          {
            id: 'plan-b',
            strategy: 'paid-edit',
            base: 'source',
            helpers: [],
            action: { kind: 'image-edit', prompt: 'LOCAL EDIT: Glass.', sourceAssetId: 'source', maskAssetId: 'mask', explanation: 'Paid.', targetRegionId: null, requirementIds: ['req-1'] },
          },
        ],
      },
    }, noPaidReq)).toThrow();
  });

  it('packs ONE contact sheet (ORIG + A/B/C) for batch critic and enforces top-2 cap on crop inspect', () => {
    const request = makeBatchCriticRequest();
    const contract = prepareGeneralImageModelContract(request);
    expect(contract.previews).toHaveLength(1);
    const meta = JSON.parse(contract.previews[0]!.metadata) as { kind: string; panels: Array<{ label: string; assetId: string }> };
    expect(meta.kind).toBe('multi-candidate-overview-sheet');
    expect(meta.panels.map(p => `${p.label}:${p.assetId}`)).toEqual([
      'ORIG:source',
      'A:candidate-1',
      'B:candidate-2',
      'C:candidate-3',
    ]);
    expect(contract.turnGuidance).toContain('declare exactly two candidate labels');
    expect(JSON.stringify(contract.schema)).toContain('batch-critique');

    // Inspecting top-2 candidates is allowed.
    const top2Inspect = validateGeneralImageModelProposal({
      proposal: {
        kind: 'inspect',
        shortlist: ['A', 'C'],
        views: [
          { assetId: 'candidate-1', rect: { x: 10, y: 10, width: 200, height: 200 }, zoom: 2 },
          { assetId: 'candidate-3', rect: { x: 10, y: 10, width: 200, height: 200 }, zoom: 2 },
        ],
      },
    }, request);
    expect(top2Inspect.kind).toBe('inspect');

    const views = [{ assetId: 'candidate-2', rect: { x: 10, y: 10, width: 200, height: 200 } }];
    expect(() => validateGeneralImageModelProposal({ proposal: { kind: 'inspect', views } }, request)).toThrow(expect.objectContaining({ reason: 'invalid-proposal', detail: expect.stringMatching(/shortlist/) }));
    expect(() => validateGeneralImageModelProposal({ proposal: { kind: 'inspect', shortlist: ['A', 'C'], views } }, request)).toThrow(expect.objectContaining({ reason: 'invalid-proposal', detail: expect.stringMatching(/shortlist/) }));

    // Batch critique validates ranking + per-candidate findings.
    const ranked = validateGeneralImageModelProposal({
      proposal: {
        kind: 'batch-critique',
        ranking: ['C', 'A', 'B'],
        winnerLabel: 'C',
        summary: 'Candidate C has the cleanest depth and reflections.',
        candidates: [
          { label: 'C', verdict: 'accept', uncertainReason: null, summary: 'Clean recessed glass.', issues: [], metRequirementIds: ['req-1', 'req-2'], unmetRequirementIds: [], findings: [] },
          { label: 'A', verdict: 'revise', uncertainReason: null, summary: 'Slight dark rim.', issues: ['Dark rim'], metRequirementIds: ['req-2'], unmetRequirementIds: ['req-1'], findings: [] },
          { label: 'B', verdict: 'revise', uncertainReason: null, summary: 'Flat interiors.', issues: ['Flat interiors'], metRequirementIds: ['req-2'], unmetRequirementIds: ['req-1'], findings: [] },
        ],
      },
    }, request);
    expect(ranked.kind).toBe('batch-critique');

    // Enforces top-2 crop cap against final ranking: inspecting C (candidate-3) then ranking A, B, C puts C outside top 2 -> rejected!
    const inspectedCOnly = makeBatchCriticRequest({
      batchReview: {
        ...request.batchReview!,
        shortlistedCandidateIds: ['candidate-1', 'candidate-3'],
      },
    });
    expect(() => validateGeneralImageModelProposal({
      proposal: {
        kind: 'batch-critique',
        ranking: ['A', 'B', 'C'],
        winnerLabel: 'A',
        summary: 'A and B ranked ahead of inspected C.',
        candidates: [
          { label: 'A', verdict: 'accept', uncertainReason: null, summary: 'Good A.', issues: [], metRequirementIds: ['req-1', 'req-2'], unmetRequirementIds: [], findings: [] },
          { label: 'B', verdict: 'revise', uncertainReason: null, summary: 'Okay B.', issues: ['Minor'], metRequirementIds: ['req-2'], unmetRequirementIds: ['req-1'], findings: [] },
          { label: 'C', verdict: 'revise', uncertainReason: null, summary: 'Weak C.', issues: ['Weak'], metRequirementIds: ['req-2'], unmetRequirementIds: ['req-1'], findings: [] },
        ],
      },
    }, inspectedCOnly)).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));
  });

  it('offers strict OpenAI-compatible planWithDifficulty when planDifficultyAllowed is set while preserving legacy plan schema', () => {
    const ajv = new Ajv();
    const withDiff = prepareGeneralImageModelContract(makePlannerRequest({ planRequired: true, planDifficultyAllowed: true }));
    const legacyPlan = { proposal: { kind: 'plan', requirements: ['Recolor door.'], methodRequirements: [], summary: 'Plan.', initialAction: null } };
    const ratedPlan = { proposal: { kind: 'plan', requirements: ['Match glass.'], methodRequirements: [], summary: 'Hard plan.', difficulty: 'hard', initialAction: null } };
    expect(ajv.validate(withDiff.schema, legacyPlan)).toBe(true);
    expect(ajv.validate(withDiff.schema, ratedPlan)).toBe(true);
    expect(validateGeneralImageModelProposal(ratedPlan, makePlannerRequest({ planRequired: true, planDifficultyAllowed: true }))).toMatchObject({ kind: 'plan', difficulty: 'hard' });
    const withoutDiff = makePlannerRequest({
      multiPlan: {
        version: GENERAL_IMAGE_MULTI_PLAN_SCHEMA, trigger: 'hard-intent', minPlans: 2, maxPlans: 3,
        maxPaidImageBranches: 0, maxConcurrentOnDevice: 3,
      },
    });
    expect(ajv.validate(prepareGeneralImageModelContract(withoutDiff).schema, legacyPlan)).toBe(true);
    expect(ajv.validate(prepareGeneralImageModelContract(withoutDiff).schema, ratedPlan)).toBe(false);
    expect(() => validateGeneralImageModelProposal(ratedPlan, withoutDiff)).toThrow();
    // Every choice in anyOf stays OpenAI strict-compatible (required === Object.keys(properties)).
    const choices = (withDiff.schema as { properties: { proposal: { anyOf: Array<{ properties: Record<string, unknown>; required: string[]; additionalProperties: boolean }> } } }).properties.proposal.anyOf;
    for (const choice of choices) {
      expect(choice.additionalProperties).toBe(false);
      expect(new Set(choice.required)).toEqual(new Set(Object.keys(choice.properties)));
    }
  });

  it.each(['accept', 'revise'] as const)('rejects a batch %s verdict that omits a visual requirement', verdict => {
    const request = makeBatchCriticRequest();
    const review = {
      label: 'A', verdict, summary: 'The glass has depth.', issues: [],
      metRequirementIds: ['req-1'], unmetRequirementIds: [], findings: [],
    };
    const proposal = {
      kind: 'batch-critique', ranking: ['A', 'B', 'C'], winnerLabel: 'A', summary: 'A has the best glass.',
      candidates: [
        review,
        { ...review, label: 'B', verdict: 'reject' },
        { ...review, label: 'C', verdict: 'reject' },
      ],
    };
    expect(() => validateGeneralImageModelProposal({ proposal }, request))
      .toThrow(expect.objectContaining({ reason: 'invalid-proposal', detail: expect.stringContaining('every visual requirement') }));
    expect(validateGeneralImageModelProposal({ proposal: {
      ...proposal, candidates: [{ ...review, unmetRequirementIds: ['req-2'] }, ...proposal.candidates.slice(1)],
    } }, request)).toMatchObject({ kind: 'batch-critique' });
  });

  it('never removes critic crop access when a batch overview sheet downsamples full-resolution previews into <=254px low-detail panels', () => {
    const src300 = pngDataUrl(300, 300, [40, 40, 40]);
    const a300 = pngDataUrl(300, 300, [180, 50, 50]);
    const b300 = pngDataUrl(300, 300, [50, 180, 60]);
    const c300 = pngDataUrl(300, 300, [50, 70, 200]);

    const request = makeBatchCriticRequest({
      assets: [{ id: 'source', name: 'Source', role: 'source', width: 300, height: 300 }],
      previews: [
        { assetId: 'source', role: 'source', dataUrl: src300, width: 300, height: 300 },
        { assetId: 'candidate-1', role: 'candidate', dataUrl: a300, width: 300, height: 300 },
        { assetId: 'candidate-2', role: 'candidate', dataUrl: b300, width: 300, height: 300 },
        { assetId: 'candidate-3', role: 'candidate', dataUrl: c300, width: 300, height: 300 },
      ],
    });

    const contract = prepareGeneralImageModelContract(request);
    // Overview sheet packed the 300x300 previews into <=254px low-detail panels.
    const sheetMeta = JSON.parse(contract.previews[0]!.metadata) as { kind: string; cellWidth: number; cellHeight: number; overviewDownsampled: boolean };
    expect(sheetMeta.kind).toBe('multi-candidate-overview-sheet');
    expect(sheetMeta.cellWidth).toBeLessThanOrEqual(254);
    expect(sheetMeta.overviewDownsampled).toBe(true);
    expect(contract.previews[0]!.detail).toBe('low');

    // Critic retains detail access to every candidate; the editor pairs the source crop.
    const turnMeta = JSON.parse(contract.turnMetadata) as { inspectionAssetIds?: string[] };
    expect(turnMeta.inspectionAssetIds).toEqual(['candidate-1', 'candidate-2', 'candidate-3']);
    expect(JSON.stringify(contract.schema)).toContain('"inspect"');

    const cropInspect = validateGeneralImageModelProposal({
      proposal: {
        kind: 'inspect',
        shortlist: ['A', 'B'],
        views: [
          { assetId: 'candidate-1', rect: { x: 20, y: 20, width: 120, height: 120 }, zoom: 2 },
          { assetId: 'candidate-2', rect: { x: 20, y: 20, width: 120, height: 120 }, zoom: 2 },
        ],
      },
    }, request);
    expect(cropInspect.kind).toBe('inspect');
  });
});
