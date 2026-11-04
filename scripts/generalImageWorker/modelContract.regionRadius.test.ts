import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

const planner: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'radius-task', intentEpoch: 0, role: 'planner', routingPolicyId: 'policy', routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000,
  planAllowed: true, goal: 'Replace the background behind the mailboxes.', assets: [{ id: 'source', name: 'Source', role: 'source', width: 100, height: 100 }], journal: [], previews: [], feedback: '', previousProgram: null,
  shareEvidence: true, remainingInspections: 2, observations: [], userDirections: [], remainingExperiments: 4, imageServicesAllowed: false, maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Replace the background.' }], step: 6, remainingRegionOperations: 3,
};
// w15 s02 model-7: the strict schema required an integer radius on this invert and the model emitted 7,600 spaces after "radiusPx": until max_output_tokens.
const derive = (operation: string, radiusPx: unknown) => ({ kind: 'region', operation: { kind: 'derive', operation, regionIds: operation === 'union' ? ['region_1_1', 'region_1_2'] : ['region_5'], radiusPx }, explanation: 'Invert the protected mailbox bank to target the background.', zeroMatchFallback: null, requirementIds: null });

describe('nullable derive radius', () => {
  it('admits the w15 s02 invert with radiusPx null and keeps an integer radius for dilate and erode', () => {
    const schema = prepareGeneralImageModelContract(planner).schema;
    const validator = new Ajv();
    expect(validator.validate(schema, { proposal: derive('invert', null) })).toBe(true);
    expect(validator.validate(schema, { proposal: derive('invert', 0) })).toBe(false);
    expect(prepareGeneralImageModelContract(planner).instructions).toContain('radiusPx is null except for dilate or erode.');
    expect(validateGeneralImageModelProposal({ proposal: derive('invert', null) }, planner)).toEqual({ kind: 'region', operation: { kind: 'derive', operation: 'invert', regionIds: ['region_5'] }, explanation: derive('invert', null).explanation, requirementIds: [] });
    expect(validateGeneralImageModelProposal({ proposal: derive('union', null) }, planner)).toMatchObject({ operation: { kind: 'derive', operation: 'union' } });
    expect(validateGeneralImageModelProposal({ proposal: derive('dilate', 2) }, planner)).toMatchObject({ operation: { operation: 'dilate', radiusPx: 2 } });
    const { kind: _kind, requirementIds: _ids, ...initialAction } = derive('invert', null);
    expect(validateGeneralImageModelProposal({ proposal: { kind: 'plan', requirements: ['Replace the background.'], methodRequirements: [], summary: 'Invert, then edit.', initialAction: { kind: 'region', ...initialAction } } }, planner)).toMatchObject({ kind: 'plan', initialAction: { operation: { kind: 'derive', operation: 'invert', regionIds: ['region_5'] } } });
  });

  it('still refuses a zero or fractional radius', () => {
    for (const radiusPx of [0, 1.5, 257]) expect(() => validateGeneralImageModelProposal({ proposal: derive('dilate', radiusPx) }, planner)).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));
  });
});
