import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract } from './modelContract';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';

const source = { id: 'source', name: 'warehouse-lockers-composite.webp', role: 'source' as const, width: 1380, height: 698 };
const sourcePreview = { assetId: 'source', role: 'source' as const, width: 512, height: 259, dataUrl: 'data:image/png;base64,c291cmNl' };

function plannerRequest(goal: string, imageServicesAllowed = false): GeneralImageModelRequest {
  const req: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId: 'composite-task',
    intentEpoch: 0,
    role: 'planner',
    routingPolicyId: 'policy',
    routing: { route: 'routine', reason: 'routine' },
    maxModelCostMicros: 1_500_000,
    planAllowed: true,
    goal,
    assets: [source],
    journal: [],
    previews: [sourcePreview],
    feedback: '',
    previousProgram: null,
    shareEvidence: true,
    remainingInspections: 4,
    observations: [],
    userDirections: [],
    remainingExperiments: 8,
    imageServicesAllowed,
    maxImageCostMicros: 0,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }],
    step: 1,
  };
  bindGeneralImagePythonToolContext(
    req,
    qualifiedGeneralImagePythonTools({ imageId: `sha256:${'a'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION }),
    () => true,
  );
  return req;
}

describe('composite realism planning guidance', () => {
  it('instructs the planner to inventory every pasted element and plan per element for composite-realism goals', () => {
    const attemptA = prepareGeneralImageModelContract(plannerRequest('This was badly photoshopped — make it look like one real photo.'));
    const attemptB = prepareGeneralImageModelContract(plannerRequest('Match the two men and the lockers to the warehouse lighting and colour, add soft shadows on the floor under them, and soften the cut-out edges.'));
    const plain = prepareGeneralImageModelContract(plannerRequest('Recolor the truck deep blue.'));

    // Role-static instructions stay byte-identical for prompt caching.
    expect(attemptA.instructions).toBe(plain.instructions);
    expect(attemptB.instructions).toBe(plain.instructions);

    for (const contract of [attemptA, attemptB]) {
      expect(contract.turnGuidance).toContain('inventory every pasted element');
      expect(contract.turnGuidance).toContain('people');
      expect(contract.turnGuidance).toContain('harmonize_subject_to_scene');
      expect(contract.turnGuidance).toContain('add_contact_shadow');
      expect(contract.turnGuidance).toContain('defringe_subject_edges');
      expect(contract.turnGuidance).toContain('image-generation service');
    }
    expect(plain.turnGuidance).not.toContain('inventory every pasted element');
  });
});
