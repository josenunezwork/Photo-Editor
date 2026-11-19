import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract } from './modelContract';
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
});
