import { describe, expect, it } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { SelectiveCropSpec } from '@/lib/automation/generalImage/layerProgramTypes';
import { planSelectiveCrop } from '@/lib/automation/generalImage/selectiveCrop';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

// Live goalbank 2026-12-09: three of eight reframe goals ("square centred on the product", "margin around the strap")
// ended planner-unsupported because the plan hint steered every crop to padding=refuse, and the subject's window
// left the photo. The planner cannot see that geometry, so the hint has to say when padding is the only answer.
const scene: LayerProgramWireScene = {
  native: { width: 1536, height: 1024 },
  working: { width: 1536, height: 1024 },
  backdrop: 'plain',
  subject: null,
  tilt: 0,
  corners: [],
  logoReference: false,
  upscale: true,
  markRemoval: false,
  localSkills: 'qualified',
  localSkillSegmentation: true,
  inpaintDonorAvailable: true,
  inpaintLamaAvailable: true,
  generativeEditAvailable: false,
  parts: [
    { pick: 1, id: 'watch', kind: 'product', label: 'Watch', box: { left: 1800, top: 800, right: 6700, bottom: 10000 }, reliable: true },
  ],
};

function planRequest(goal: string): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'reframe-padding', intentEpoch: 0, role: 'planner', goal,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Photo', width: 1536, height: 1024 }], previews: [],
    layerProgram: { mode: 'plan', scene, refusedRungs: [] },
  };
}

const watchSquare: SelectiveCropSpec = {
  kind: 'crop', box: { left: 1800, top: 800, right: 6700, bottom: 10000 }, width: 1, height: 1, native: true, margin: 0.05, padding: 'refuse',
};

describe('plan hint: crop padding', () => {
  it('tells the planner to pad with the backdrop when the whole subject and its margin must stay in the crop', () => {
    const { instructions } = prepareGeneralImageModelContract(planRequest('Crop to a square centred on the watch.'));
    expect(instructions).toContain('reframe.kind=crop');
    expect(instructions).not.toContain('Use padding=refuse unless the person allows padding');
    expect(instructions).toContain('Use padding=auto when the crop must keep the whole subject and its margin');
    expect(instructions).toContain('padding=refuse only when the person asks not to extend or pad the photo');
  });

  it('admits the padded square crop the planner is now told to write', () => {
    const request = planRequest('Crop to a square centred on the watch.');
    const reframe = { ...watchSquare, padding: 'auto' };
    expect(validateGeneralImageModelProposal({ proposal: {
      kind: 'layer-program-plan', queries: [], pre: [], post: [], reframe,
      intent: [{ id: 'crop-watch', layerId: 'reframe', say: 'Crop to a square centred on the watch.' }],
      summary: 'Square crop centred on the watch.',
    } }, request)).toMatchObject({ reframe });
  });

  it('padding=auto changes nothing for a crop that fits, and turns the live cannot-fit square into a padded one', () => {
    const native = { width: 1536, height: 1024 };
    // The live watch reply: refuse cannot fit; auto pads.
    expect(planSelectiveCrop(native, watchSquare)).toEqual({ status: 'cannot-fit' });
    expect(planSelectiveCrop(native, { ...watchSquare, padding: 'auto' }).status).toBe('pads');
    // The live mug reply fits: the geometry is identical under either value, so its pixels cannot move.
    const mug: SelectiveCropSpec = { ...watchSquare, box: { left: 3650, top: 2400, right: 8000, bottom: 8000 }, margin: 0.08 };
    const refused = planSelectiveCrop(native, mug);
    expect(refused.status).toBe('fits');
    expect(planSelectiveCrop(native, { ...mug, padding: 'auto' })).toEqual(refused);
  });
});
