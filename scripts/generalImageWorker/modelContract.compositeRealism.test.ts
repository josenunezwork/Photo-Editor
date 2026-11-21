import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract } from './modelContract';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';

const source = { id: 'source', name: 'warehouse-lockers-composite.webp', role: 'source' as const, width: 1380, height: 698 };
const sourcePreview = { assetId: 'source', role: 'source' as const, width: 512, height: 259, dataUrl: 'data:image/png;base64,c291cmNl' };

function plannerRequest(
  goal: string,
  imageServicesAllowed = false,
  overrides: Partial<GeneralImageModelRequest> = {},
): GeneralImageModelRequest {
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
    ...overrides,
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
      expect(contract.turnGuidance).toContain('composite_floor_shadow');
      expect(contract.turnGuidance).toContain('floor-only approved area');
      expect(contract.turnGuidance).toContain('image-generation service');
    }
    expect(plain.turnGuidance).not.toContain('inventory every pasted element');
  });

  it('tells the planner when to composite a floor-only shadow from a prior candidate onto an on-device lit base', () => {
    const req = plannerRequest(
      'The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor, light that matches the warehouse.',
      true,
      {
        step: 2,
        routing: { route: 'repair', reason: 'candidate-revision' },
        feedback: 'Added a soft floor contact shadow under the lockers, but shifted the dark brown metal cabinet frames to light cool grey.',
      },
    );
    const contract = prepareGeneralImageModelContract(req);
    expect(contract.turnGuidance).toContain('lit["subjectMask"] as subject_mask');
    expect(contract.turnGuidance).toContain('the people as protect_mask');
    expect(contract.turnGuidance).toContain('Name the subject and floor with maskRegionIds so the host does not clip the bridged seam');
    expect(contract.turnGuidance).toContain('For small enclosed holes confirmed to be visible floor, set fill_floor_holes_px');
    expect(contract.turnGuidance).toContain('Leave cast_strength and softness_px unset for a wide standing object');
    expect(contract.turnGuidance).toContain('composite_floor_shadow');
    expect(contract.turnGuidance).toContain('images["previous-candidate"]');
    expect(contract.turnGuidance).toContain('subject_mask=subject_mask');
    expect(contract.turnGuidance).toContain('edit_mask=approved_mask');
  });
});
