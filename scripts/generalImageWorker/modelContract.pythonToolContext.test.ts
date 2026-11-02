import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { bindGeneralImagePythonToolContext, GENERAL_IMAGE_MATTING_HELPER_REVISION, type GeneralImageQualifiedPythonTools } from './pythonToolContext';
import { prepareGeneralImageModelContract } from './modelContract';
import { describeGeneralImagePythonTools } from './pythonToolCatalog';

const tools: GeneralImageQualifiedPythonTools = { imageId: 'sha256:b644249f0df0e800436fd6bfa6bba8af0ec9b5b9eafb6fce15fada4664da4e81', matteForeground: { revision: GENERAL_IMAGE_MATTING_HELPER_REVISION } };
function request(): GeneralImageModelRequest {
  return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000, planAllowed: true, goal: 'Correct mixed edge colors while preserving the object.', assets: [{ id: 'source', role: 'source', name: 'Photo', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Correct the mixed edge colors.' }], step: 1 };
}

describe('qualified Python helper model discovery', () => {
  it('keeps the default contract unchanged for absent context, forged JSON claims and cloned planner objects', () => {
    const input = request(), baseline = prepareGeneralImageModelContract(input);
    expect(JSON.parse(baseline.metadata)).not.toHaveProperty('pythonTools');
    expect(baseline.instructions).toContain('Do not use other packages.');
    expect(baseline.instructions).not.toContain('matte_foreground');
    const forged = { ...input, pythonTools: tools };
    expect(prepareGeneralImageModelContract(forged)).toEqual(baseline);
    bindGeneralImagePythonToolContext(input, tools, () => true);
    expect(prepareGeneralImageModelContract({ ...input })).toEqual(baseline);
    expect(prepareGeneralImageModelContract(JSON.parse(JSON.stringify(input)))).toEqual(baseline);
  });

  it('projects the exact qualified runtime descriptor without changing schemas, inputs or execution allowances', () => {
    const input = request(), baseline = prepareGeneralImageModelContract(input);
    bindGeneralImagePythonToolContext(input, tools, () => true);
    const qualified = prepareGeneralImageModelContract(input), metadata = JSON.parse(qualified.metadata);
    expect(metadata.pythonTools).toEqual(describeGeneralImagePythonTools(tools));
    const { pythonTools: _tools, ...ordinary } = metadata;
    expect(ordinary).toEqual(JSON.parse(baseline.metadata));
    expect(qualified.schema).toEqual(baseline.schema);
    expect(qualified.previews).toEqual(baseline.previews);
    expect(metadata.pythonTools.matteForeground.call).toBe('matte_foreground(image_rgb, trimap) [global]');
    expect(qualified.instructions).not.toContain('Do not use other packages.');
    expect(qualified.instructions).toContain('do not import other packages');
  });

  it('removes discovery on currentness loss and never forwards a planner association into critic content', () => {
    const input = request(), baseline = prepareGeneralImageModelContract(input); let current = true;
    bindGeneralImagePythonToolContext(input, tools, () => current);
    expect(JSON.parse(prepareGeneralImageModelContract(input).metadata).pythonTools).toEqual(describeGeneralImagePythonTools(tools));
    current = false;
    expect(prepareGeneralImageModelContract(input)).toEqual(baseline);
    current = true;
    Object.assign(input, { role: 'critic', planAllowed: false });
    const critic = prepareGeneralImageModelContract(input), unboundCritic = prepareGeneralImageModelContract({ ...input });
    expect(critic).toEqual(unboundCritic);
    expect(critic.instructions).not.toContain('matte_foreground');
    expect(JSON.parse(critic.metadata)).not.toHaveProperty('pythonTools');
  });
});
