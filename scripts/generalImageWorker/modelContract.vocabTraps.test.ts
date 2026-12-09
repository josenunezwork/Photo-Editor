import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import type { GeneralImageLayerProgramContext, LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

// The planner copy must not steer toward something the host refuses, nor teach a reply its own schema rejects.
const scene: LayerProgramWireScene = {
  native: { width: 1000, height: 800 },
  working: { width: 1000, height: 800 },
  backdrop: 'plain',
  subject: { x: 150, y: 100, width: 500, height: 600 },
  tilt: 0,
  corners: ['bottom-right'],
  logoReference: true,
  upscale: false,
  inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [{ pick: 1, id: 'badge', kind: 'mark', label: 'Corner badge', box: { left: 7800, top: 8200, right: 9800, bottom: 9800 }, reliable: true }],
};
const context: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] };

function request(goal: string, imageServicesAllowed: boolean): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'lp-vocab', intentEpoch: 0, role: 'planner', goal,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true, planAllowed: false, imageServicesAllowed, maxImageCostMicros: imageServicesAllowed ? 200_000 : 0, maxModelCostMicros: 200_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Locker', width: 1000, height: 800 }], previews: [], layerProgram: context,
  };
}
const text = (req: GeneralImageModelRequest): string => {
  const contract = prepareGeneralImageModelContract(req, true);
  return [contract.instructions, contract.metadata, contract.turnMetadata, contract.turnGuidance].join('\n');
};
const plan = (source: unknown) => ({ proposal: {
  kind: 'layer-program-plan', intent: [{ id: 'i', say: 'Place the logo.', layerId: 'logo' }], queries: [],
  pre: [{ id: 'logo', kind: 'patch', where: { pick: 1 }, source, detail: 'none' }], reframe: null, post: [], summary: 'Place the logo.',
} });

describe('LayerProgram planner vocabulary traps', () => {
  it('offers generation for outpaint but not for a new scene, which the host refuses', () => {
    const generative = text(request('Extend the photo on the left.', true));
    expect(generative).toContain('such as outpaint.');
    expect(generative).not.toContain('new scene');
  });

  it('teaches corner-inset without a box, as its schema variant requires', () => {
    const req = request('Replace the corner logo with the attached logo.', false);
    const copy = text(req);
    expect(copy).toContain('fit:"corner-inset"');
    expect(copy).not.toMatch(/corner-inset"\)? with box/);
    const validate = new Ajv().compile(prepareGeneralImageModelContract(req, true).schema);
    for (const [source, valid] of [
      [{ asset: 'logo', fit: 'corner-inset' }, true],
      [{ asset: 'logo', fit: 'contain', box: null }, true],
      [{ asset: 'logo', fit: 'corner-inset', finish: 'print' }, false],
      [{ asset: 'logo', fit: 'corner-inset', box: { left: 7000, top: 7000, right: 9000, bottom: 9000 } }, false],
    ] as const) {
      const reply = plan(source);
      expect(validate(reply), JSON.stringify(source)).toBe(valid);
      // What the schema admits, admission admits.
      if (valid) expect(validateGeneralImageModelProposal(reply, req).kind).toBe('layer-program-plan');
    }
  });
});
