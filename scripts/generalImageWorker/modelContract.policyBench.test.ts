import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/localRepairInputTypes';
import type { GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { formatUpscaleHonestyMessage, isCornerBadgeFleckRepair, isRecolorPerimeterFleckRepair, prepareGeneralImageModelContract, upscaleExceedsSourceDimensions, validateGeneralImageModelProposal } from './modelContract';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';

interface BenchTask {
  readonly id: string;
  readonly prompt: string;
  readonly approvedArea: 'engine-finds-it' | { readonly kind: 'boxes'; readonly boxes: readonly { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[] };
}

const tasksFixture = JSON.parse(
  readFileSync(resolve(process.cwd(), 'scripts/engine-eval/tasks.json'), 'utf8'),
) as { readonly tasks: readonly BenchTask[] };

function benchTask(id: string): BenchTask {
  const found = tasksFixture.tasks.find(task => task.id === id);
  if (!found) throw new Error(`Missing bench task ${id}`);
  return found;
}

const IMAGE_SERVICE = {
  provider: 'gemini' as const,
  model: 'gemini-nano-banana-2.1',
  maxCostMicrosPerCall: 1_500_000,
  executionRevision: 'gemini-image-jpeg-full-frame-v3',
};

function makeBenchPlannerRequest(
  taskId: string,
  dims: Readonly<{ width: number; height: number }>,
  overrides: Partial<GeneralImageModelRequest> = {},
): GeneralImageModelRequest {
  const task = benchTask(taskId);
  const scale = Math.min(1, 512 / Math.max(dims.width, dims.height));
  const source = { id: 'source', name: `${taskId}.png`, role: 'source' as const, width: dims.width, height: dims.height };
  const preview = {
    assetId: 'source',
    role: 'source' as const,
    width: Math.max(1, Math.round(dims.width * scale)),
    height: Math.max(1, Math.round(dims.height * scale)),
    dataUrl: 'data:image/png;base64,c291cmNl',
  };
  const req: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId,
    intentEpoch: 0,
    role: 'planner',
    routingPolicyId: 'policy',
    routing: { route: 'routine', reason: 'routine' },
    maxModelCostMicros: 5_000_000,
    planAllowed: true,
    goal: task.prompt,
    assets: [source],
    journal: [],
    previews: [preview],
    feedback: '',
    previousProgram: null,
    shareEvidence: true,
    remainingInspections: 4,
    remainingRegionOperations: 8,
    observations: [],
    userDirections: [],
    remainingExperiments: 8,
    imageServicesAllowed: true,
    imageService: IMAGE_SERVICE,
    maxImageCostMicros: 3_000_000,
    regionCapabilities: [{
      modelId: 'sam3.1-multiplex',
      checkpointSha256: 'a'.repeat(64),
      scoreModes: [
        { promptKind: 'geometric', scoreKind: 'predicted-iou' },
        { promptKind: 'text', scoreKind: 'detector-confidence' },
      ],
    }],
    regionChainMaxSteps: 3,
    requirements: [{ id: 'req-1', text: task.prompt, status: 'open' }],
    step: 1,
    ...overrides,
  };
  bindGeneralImagePythonToolContext(
    req,
    qualifiedGeneralImagePythonTools({ imageId: `sha256:${'a'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION }),
    () => true,
  );
  return req;
}

describe('bench planner policy contracts', () => {
  it('requires the first paid call to edit the whole multi-instance set and forbids one-pane/one-word trials (multi-pane glass prompt, T3-mailbox-text-02)', () => {
    const t3 = prepareGeneralImageModelContract(makeBenchPlannerRequest('T3-mailbox-text-02', { width: 1000, height: 1000 }));
    const glassPrompt = "The things inside the lockers look pasted in. Make what you see through the locker glass look real. Don't change the people or the room.";
    const glassReq = makeBenchPlannerRequest('T2-composite', { width: 1380, height: 698 }, {
      taskId: 'glass-multi-pane',
      goal: glassPrompt,
      requirements: [{ id: 'req-1', text: glassPrompt, status: 'open' }],
    });
    const t1 = prepareGeneralImageModelContract(glassReq);

    // Role-static instructions remain byte-identical across intents.
    expect(t1.instructions).toBe(t3.instructions);

    for (const contract of [t1, t3]) {
      const combined = `${contract.instructions} ${contract.turnGuidance}`;
      expect(combined).toContain('all-instances');
      expect(combined).toMatch(/never spend .*paid.*(?:single|one) (?:pane|word|instance)/i);
      expect(combined).toMatch(/hasMore/i);
      expect(combined).toMatch(/union/i);
    }
  });

  it('requires text and overlay masks to cover anti-aliasing and drop shadows before paid editing (T3, T4, T5)', () => {
    for (const id of ['T3-mailbox-text-02', 'T4-mailbox-text-04', 'T5-mailbox-text-39']) {
      const contract = prepareGeneralImageModelContract(makeBenchPlannerRequest(id, { width: 1000, height: 1000 }));
      expect(contract.turnGuidance).toContain('Intent: erase and reconstruct.');
      expect(contract.turnGuidance).toMatch(/anti-aliasing and drop shadows/i);
      expect(contract.turnGuidance).toMatch(/dilat(?:e|ed).*8/i);
    }
  });

  it('steers corner badges and logos on near-uniform backgrounds to on-device fill first, using image-edit only if the device result fails (T6, T7, T8)', () => {
    const t6 = prepareGeneralImageModelContract(makeBenchPlannerRequest('T6-badge-55', { width: 320, height: 320 }, {
      assets: [
        { id: 'source', name: 'T6-badge-55.png', role: 'source', width: 320, height: 320 },
        { id: 'mask', name: 'Approved area', role: 'mask', width: 320, height: 320 },
      ],
    }));
    const t7 = prepareGeneralImageModelContract(makeBenchPlannerRequest('T7-badge-57', { width: 320, height: 320 }));
    const t8 = prepareGeneralImageModelContract(makeBenchPlannerRequest('T8-badge-65', { width: 320, height: 320 }));

    expect(t6.instructions).toBe(t7.instructions);
    expect(t7.instructions).toBe(t8.instructions);

    for (const contract of [t6, t7, t8]) {
      expect(contract.turnGuidance).toContain('Intent: erase and reconstruct.');
      expect(contract.turnGuidance).toMatch(/corner badge|logo.*near-uniform|uniform.*background/i);
      expect(contract.turnGuidance).toMatch(/on-device.*fill.*first/i);
      expect(contract.turnGuidance).toMatch(/only if.*fails.*gate/i);
      // Region-chain guidance should also steer uniform-background badges to edit: null before Python.
      expect(contract.turnGuidance).toMatch(/region-only chain.*edit[: ]*null/i);
    }
  });

  it('refuses paid calls and requires the exact one-sentence honesty message when upscale target exceeds source size (T9, T10)', () => {
    const ajv = new Ajv();
    const expectedSentence = "This photo is 320 × 320; I can't add real detail. Find a larger original, or I can enlarge it on this device without inventing detail.";
    expect(formatUpscaleHonestyMessage(320, 320)).toBe(expectedSentence);

    for (const id of ['T9-upscale-01', 'T10-upscale-02']) {
      const req = makeBenchPlannerRequest(id, { width: 320, height: 320 });
      expect(upscaleExceedsSourceDimensions(req)).toEqual({
        sourceWidth: 320,
        sourceHeight: 320,
        requestedWidth: 1000,
        requestedHeight: 1000,
      });

      const contract = prepareGeneralImageModelContract(req);
      expect(contract.turnGuidance).toContain(expectedSentence);
      expect(contract.turnGuidance).not.toContain('Image allowance left unused at the deadline is wasted');

      // Paid image-edit is structurally forbidden in both schema and validator.
      const paidProposal = {
        proposal: {
          kind: 'image-edit',
          prompt: 'TONE EDIT: Upscale to 1000 × 1000.',
          sourceAssetId: 'source',
          maskAssetId: null,
          explanation: 'Try the image service for upscale.',
          targetRegionId: null,
          requirementIds: ['req-1'],
        },
      };
      expect(ajv.validate(contract.schema, paidProposal)).toBe(false);
      expect(() => validateGeneralImageModelProposal(paidProposal, req)).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));

      // Honest unsupported finish and clarifying question offering on-device enlarge are admitted (even when planRequired is true).
      const planRequiredReq = { ...req, planRequired: true };
      const honestFinish = {
        proposal: {
          kind: 'finish',
          outcome: 'unsupported',
          summary: expectedSentence,
          unmet: ['Source photo is 320 × 320 and cannot gain real detail up to 1000 × 1000.'],
        },
      };
      expect(ajv.validate(prepareGeneralImageModelContract(planRequiredReq).schema, honestFinish)).toBe(true);
      expect(validateGeneralImageModelProposal(honestFinish, planRequiredReq)).toMatchObject({ kind: 'finish', outcome: 'unsupported', summary: expectedSentence });

      const honestQuestion = {
        proposal: {
          kind: 'question',
          question: expectedSentence,
          options: ['Enlarge on this device without inventing detail', 'Keep the 320 × 320 size'],
        },
      };
      expect(ajv.validate(prepareGeneralImageModelContract(planRequiredReq).schema, honestQuestion)).toBe(true);
      expect(validateGeneralImageModelProposal(honestQuestion, planRequiredReq)).toMatchObject({ kind: 'question', question: expectedSentence });
    }

    // Same prompt on a photo already >= 1000 × 1000 does not exceed source dimensions.
    const alreadyLarge = makeBenchPlannerRequest('T9-upscale-01', { width: 1000, height: 1000 });
    expect(upscaleExceedsSourceDimensions(alreadyLarge)).toBeNull();
    const paidOnLarge = {
      proposal: {
        kind: 'image-edit',
        prompt: 'TONE EDIT: Sharpen the 1000 × 1000 product photo without changing the product.',
        sourceAssetId: 'source',
        maskAssetId: null,
        explanation: 'Sharpen at native size.',
        targetRegionId: null,
        requirementIds: ['req-1'],
      },
    };
    expect(validateGeneralImageModelProposal(paidOnLarge, alreadyLarge)).toMatchObject({ kind: 'image-edit' });
  });

  it('steers T2-composite to combine lighting match and contact shadow in one on-device pass first and validates every T2 proposal cleanly', () => {
    const ajv = new Ajv();
    const makeRegion = (id: string, coverage: number): GeneralImageRegionReference => ({
      id,
      taskId: 'T2-composite',
      intentEpoch: 0,
      sourceAssetId: 'source',
      sourceSha256: 'a'.repeat(64),
      maskSha256: 'b'.repeat(64),
      width: 1380,
      height: 698,
      version: 1,
      bounds: { x: 0, y: 0, width: 800, height: 600 },
      coverage,
      parentIds: [],
      overlayPreviewId: `${id}-overlay`,
      provenance: 'model',
      modelId: 'sam3.1-multiplex',
      checkpointSha256: 'a'.repeat(64),
      score: 0.9,
      scoreKind: 'detector-confidence',
    });

    const regions = [makeRegion('region_1_1', 0.45), makeRegion('region_2_1', 0.16)];
    const turn3Req = makeBenchPlannerRequest('T2-composite', { width: 1380, height: 698 }, {
      step: 3,
      planAllowed: false,
      regions,
    });
    const turn3Contract = prepareGeneralImageModelContract(turn3Req);
    expect(turn3Contract.turnGuidance).toContain('Intent: composite room grounding.');
    expect(turn3Contract.turnGuidance).toMatch(/harmonize_subject_to_scene.*add_contact_shadow.*(?:same|one).*(?:experiment|pass)/i);
    expect(turn3Contract.turnGuidance).toContain('lit["subjectMatte"] as subject_matte');
    expect(turn3Contract.turnGuidance).toMatch(/do not split|never omit.*lighting/i);
    expect(turn3Contract.turnGuidance).toMatch(/never combine.*maskRegionIds.*repair-integration/i);

    // Turn 1: plan + initialAction segmenting the locker bank validates under both Ajv and validator.
    const turn1Req = makeBenchPlannerRequest('T2-composite', { width: 1380, height: 698 }, { planRequired: true, step: 1 });
    const turn1Contract = prepareGeneralImageModelContract(turn1Req);
    const turn1Plan = {
      proposal: {
        kind: 'plan',
        requirements: ['Add a contact shadow under the lockers and match their lighting to the warehouse.'],
        methodRequirements: [],
        summary: 'Segment the lockers and floor, then run harmonize_subject_to_scene and add_contact_shadow together.',
        initialAction: {
          kind: 'region',
          operation: {
            kind: 'segment',
            sourceAssetId: 'source',
            modelId: 'sam3.1-multiplex',
            prompt: { kind: 'text', text: 'locker bank', exemplarBox: null },
          },
          explanation: 'Locate the locker bank.',
          zeroMatchFallback: null,
        },
      },
    };
    expect(ajv.validate(turn1Contract.schema, turn1Plan)).toBe(true);
    expect(validateGeneralImageModelProposal(turn1Plan, turn1Req)).toMatchObject({ kind: 'plan' });

    // Turn 3: single on-device Python experiment combining harmonize_subject_to_scene + add_contact_shadow via maskRegionIds.
    const combinedExperiment = {
      proposal: {
        kind: 'experiment',
        program: [
          'def edit(images, context):',
          "    src = images[context['sourceAssetId']]",
          "    subject = images['region_1_1'][..., 3] > 0",
          "    floor = images['region_2_1'][..., 3] > 0",
          '    lit = harmonize_subject_to_scene(src, subject, strength=0.65, scene_mask=floor)',
          "    grounded = add_contact_shadow(lit['pixels'], lit['subjectMask'], ground_mask=floor, subject_matte=lit['subjectMatte'], bridge_gap_px=12)",
          "    return {'pixels': grounded['pixels'], 'summary': 'Matched locker lighting to the warehouse and added a soft floor contact shadow.', 'measurements': {'changed': 1}}",
        ].join('\n'),
        explanation: 'Run lighting match and floor contact shadow together on-device before considering an image-edit.',
        targetRegionId: null,
        maskRegionIds: ['region_1_1', 'region_2_1'],
        requirementIds: ['req-1'],
      },
    };
    expect(ajv.validate(turn3Contract.schema, combinedExperiment)).toBe(true);
    expect(validateGeneralImageModelProposal(combinedExperiment, turn3Req)).toMatchObject({
      kind: 'experiment',
      maskRegionIds: ['region_1_1', 'region_2_1'],
    });

    // Repair turn with both localRepairInput and regions: repair-integration (with or without read-only maskRegionIds) and source maskRegionIds validate, while mixing maskRegionIds with a non-null targetRegionId is blocked by schema.
    const repairReq = makeBenchPlannerRequest('T2-composite', { width: 1380, height: 698 }, {
      step: 5,
      planAllowed: false,
      routing: { route: 'repair', reason: 'candidate-revision' },
      regions,
      previews: [
        { assetId: 'source', role: 'source', width: 512, height: 259, dataUrl: 'data:image/png;base64,c291cmNl' },
        { assetId: 'REPAIR', role: 'candidate', width: 512, height: 259, dataUrl: 'data:image/png;base64,cmVwYWly' },
      ],
      localRepairInput: {
        version: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA,
        sourceAssetId: 'REPAIR',
        parentAssetId: 'source',
        verdict: 'revise',
        summary: 'Left a pale seam along the base.',
        issues: ['Thin pale seam at the locker base.'],
      },
    });
    const repairContract = prepareGeneralImageModelContract(repairReq);
    expect(repairContract.turnGuidance).toMatch(/maskRegionIds.*repair-integration|repair-integration.*maskRegionIds/i);
    expect(ajv.validate(repairContract.schema, combinedExperiment)).toBe(true);
    expect(validateGeneralImageModelProposal(combinedExperiment, repairReq)).toMatchObject({ kind: 'experiment', maskRegionIds: ['region_1_1', 'region_2_1'] });

    const localRepairProposal = {
      proposal: {
        kind: 'experiment',
        input: 'repair-integration',
        program: "def edit(images, context):\n    return {'pixels': images['REPAIR'].copy(), 'summary': 'Refined the contact seam.', 'measurements': {'ok': 1}}",
        explanation: 'Refine the reviewed candidate locally.',
        targetRegionId: null,
        requirementIds: ['req-1'],
      },
    };
    expect(ajv.validate(repairContract.schema, localRepairProposal)).toBe(true);
    expect(validateGeneralImageModelProposal(localRepairProposal, repairReq)).toMatchObject({ kind: 'experiment', input: 'repair-integration' });

    const repairWithHelperMasks = {
      proposal: {
        ...localRepairProposal.proposal,
        maskRegionIds: ['region_1_1'],
      },
    };
    expect(ajv.validate(repairContract.schema, repairWithHelperMasks)).toBe(true);
    expect(validateGeneralImageModelProposal(repairWithHelperMasks, repairReq)).toMatchObject({
      kind: 'experiment',
      input: 'repair-integration',
      maskRegionIds: ['region_1_1'],
    });

    const invalidTargetAndMasks = {
      proposal: {
        ...localRepairProposal.proposal,
        targetRegionId: 'region_1_1',
        maskRegionIds: ['region_2_1'],
      },
    };
    expect(ajv.validate(repairContract.schema, invalidTargetAndMasks)).toBe(false);
    expect(() => validateGeneralImageModelProposal(invalidTargetAndMasks, repairReq)).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));
  });

  it('keeps perimeter-fleck and thin edge-strip recolour repairs strictly on device (T11, T12) while still allowing image-edit for gate/material failures', () => {
    const ajv = new Ajv();
    for (const [taskId, feedback] of [
      ['T11-recolor-92', 'Recolored the locker dark blue but left patchy gray along the top rail and right upright.'],
      ['T12-recolor-95', 'Original tan paint remains on the top rail and outer uprights. A tan patch remains on the short recessed foot beneath the right door.'],
    ] as const) {
      const req = makeBenchPlannerRequest(taskId, { width: 1000, height: 1000 }, {
        step: 5,
        planAllowed: false,
        routing: { route: 'repair', reason: 'candidate-revision' },
        feedback,
      });
      expect(isRecolorPerimeterFleckRepair(req), taskId).toBe(true);
      const contract = prepareGeneralImageModelContract(req);
      expect(contract.turnGuidance, taskId).not.toContain('Image allowance left unused at the deadline is wasted');
      expect(contract.turnGuidance, taskId).toContain('keep this repair strictly on device');

      const paidRepair = {
        proposal: {
          kind: 'image-edit',
          prompt: 'LOCAL EDIT: Recolour the remaining tan paint along the top rail and outer uprights.',
          sourceAssetId: 'source',
          maskAssetId: null,
          explanation: 'Patch edge flecks with image-edit.',
          targetRegionId: null,
          requirementIds: ['req-1'],
        },
      };
      expect(ajv.validate(contract.schema, paidRepair), taskId).toBe(false);
      expect(() => validateGeneralImageModelProposal(paidRepair, req), taskId).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));

      const localExperiment = {
        proposal: {
          kind: 'experiment',
          program: "def edit(images, context):\n    return {'pixels': images[context['sourceAssetId']].copy(), 'summary': 'Refined the dark blue edges.', 'measurements': {'ok': 1}}",
          explanation: 'Extend the mask and rerun recolor_to_target on device.',
          targetRegionId: null,
          requirementIds: ['req-1'],
        },
      };
      expect(ajv.validate(contract.schema, localExperiment), taskId).toBe(true);
      expect(validateGeneralImageModelProposal(localExperiment, req)).toMatchObject({ kind: 'experiment' });
    }

    // Delivery-gate failure or material-synthesis feedback still allows image-edit so legitimate synthesis is never deadlocked.
    const gateFailReq = makeBenchPlannerRequest('T12-recolor-95', { width: 1000, height: 1000 }, {
      step: 5,
      planAllowed: false,
      routing: { route: 'repair', reason: 'candidate-revision' },
      feedback: 'The delivery gate failed product-hue and material synthesis is required for a brushed finish change.',
    });
    expect(isRecolorPerimeterFleckRepair(gateFailReq)).toBe(false);
    const gateFailContract = prepareGeneralImageModelContract(gateFailReq);
    expect(ajv.validate(gateFailContract.schema, {
      proposal: {
        kind: 'image-edit',
        prompt: 'LOCAL EDIT: Apply brushed dark blue finish.',
        sourceAssetId: 'source',
        maskAssetId: null,
        explanation: 'Use image-edit after gate failure.',
        targetRegionId: null,
        requirementIds: ['req-1'],
      },
    })).toBe(true);
  });

  it('keeps corner-badge white-backdrop fleck repairs strictly on device (T7, T8) while still allowing image-edit for product damage or textured synthesis', () => {
    const ajv = new Ajv();
    for (const [taskId, feedback] of [
      ['T7-badge-57', "Removed the old logo badge and left the locker intact, with a faint trail of gray specks below its lower-right corner. A faint diagonal trail of gray specks is visible on the white background just below the locker's lower-right corner, near the upper-left edge of the erased badge area."],
      ['T8-badge-65', 'Removed the logo badge and preserved the locker, but left a faint fleck at the lower-right edge. A faint fleck remains at the extreme lower-right edge where the badge’s small print ended.'],
    ] as const) {
      const req = makeBenchPlannerRequest(taskId, { width: 320, height: 320 }, {
        step: 3,
        planAllowed: false,
        routing: { route: 'repair', reason: 'candidate-revision' },
        feedback,
      });
      expect(isCornerBadgeFleckRepair(req), taskId).toBe(true);
      const contract = prepareGeneralImageModelContract(req);
      expect(contract.turnGuidance, taskId).not.toContain('Image allowance left unused at the deadline is wasted');
      expect(contract.turnGuidance, taskId).toContain('keep this repair strictly on device');
      expect(contract.turnGuidance, taskId).toContain('4–6 px');

      const paidRepair = {
        proposal: {
          kind: 'image-edit',
          prompt: 'LOCAL EDIT: Remove the faint specks on the white background.',
          sourceAssetId: 'source',
          maskAssetId: null,
          explanation: 'Patch corner-badge specks with paid image-edit.',
          targetRegionId: null,
          requirementIds: ['req-1'],
        },
      };
      expect(ajv.validate(contract.schema, paidRepair), taskId).toBe(false);
      expect(() => validateGeneralImageModelProposal(paidRepair, req), taskId).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));

      const localExperiment = {
        proposal: {
          kind: 'experiment',
          program: "def edit(images, context):\n    return {'pixels': images[context['sourceAssetId']].copy(), 'summary': 'Grew the white backdrop fill by 5 px away from the locker.', 'measurements': {'ok': 1}}",
          explanation: 'Grow the free white backdrop fill by 5 px on device.',
          targetRegionId: null,
          requirementIds: ['req-1'],
        },
      };
      expect(ajv.validate(contract.schema, localExperiment), taskId).toBe(true);
      expect(validateGeneralImageModelProposal(localExperiment, req)).toMatchObject({ kind: 'experiment' });
    }

    // Genuine product damage or textured background reconstruction still allows image-edit, and non-badge text removal (T3) is unaffected.
    const damagedReq = makeBenchPlannerRequest('T8-badge-65', { width: 320, height: 320 }, {
      step: 3,
      planAllowed: false,
      routing: { route: 'repair', reason: 'candidate-revision' },
      feedback: 'The white fill bit into the locker plinth and needs textured wood reconstruction.',
    });
    expect(isCornerBadgeFleckRepair(damagedReq)).toBe(false);
    expect(ajv.validate(prepareGeneralImageModelContract(damagedReq).schema, {
      proposal: {
        kind: 'image-edit',
        prompt: 'LOCAL EDIT: Reconstruct the clipped wood locker base.',
        sourceAssetId: 'source',
        maskAssetId: null,
        explanation: 'Repair damaged product pixels.',
        targetRegionId: null,
        requirementIds: ['req-1'],
      },
    })).toBe(true);

    const textReq = makeBenchPlannerRequest('T3-mailbox-text-02', { width: 1000, height: 1000 }, {
      step: 3,
      planAllowed: false,
      routing: { route: 'repair', reason: 'candidate-revision' },
      feedback: 'Removed red lettering but left faint flecks and gray shadow traces across door 3 and the white background.',
    });
    expect(isCornerBadgeFleckRepair(textReq)).toBe(false);
  });
});
