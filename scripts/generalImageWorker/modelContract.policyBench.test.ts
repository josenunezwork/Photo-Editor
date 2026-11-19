import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { formatUpscaleHonestyMessage, prepareGeneralImageModelContract, upscaleExceedsSourceDimensions, validateGeneralImageModelProposal } from './modelContract';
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
  it('requires the first paid call to edit the whole multi-instance set and forbids one-pane/one-word trials (T1-glass, T3-mailbox-text-02)', () => {
    const t1 = prepareGeneralImageModelContract(makeBenchPlannerRequest('T1-glass', { width: 1380, height: 698 }));
    const t3 = prepareGeneralImageModelContract(makeBenchPlannerRequest('T3-mailbox-text-02', { width: 1000, height: 1000 }));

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
});
