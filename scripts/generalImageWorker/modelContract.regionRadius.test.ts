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

describe('negotiated region chains', () => {
  const request = {
    ...planner,
    regionChainMaxSteps: 2,
    imageServicesAllowed: true,
    regionCapabilities: [{ modelId: 'sam', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] as const,
  };
  const segment = {
    id: '$1', minCoverage: 0.1, maxCoverage: 0.5, minScore: 0.8, scoreKind: 'predicted-iou',
    operation: { kind: 'segment', modelId: 'sam', sourceAssetId: 'source', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null, label: null } },
  };
  const invert = { id: '$2', minCoverage: 0.5, maxCoverage: 0.9, minScore: null, scoreKind: null,
    operation: { kind: 'derive', operation: 'invert', radiusPx: null, regionIds: ['$1'] } };
  const proposal = { kind: 'chain', steps: [segment, invert], edit: { stepId: '$2', prompt: 'Replace the background', requirementIds: ['req-1'] }, explanation: 'Protect the foreground.' };

  it('advertises an optional invert radius and admits a scoped two-step edit only on negotiated turns', () => {
    const schema = prepareGeneralImageModelContract(request).schema;
    expect(new Ajv().validate(schema, { proposal })).toBe(true);
    expect(new Ajv().validate(prepareGeneralImageModelContract({ ...request, regionChainMaxSteps: undefined }).schema, { proposal })).toBe(false);
    expect(prepareGeneralImageModelContract(request).turnGuidance).toContain('prefer one chain');
    expect(validateGeneralImageModelProposal({ proposal }, request)).toMatchObject({ kind: 'chain', steps: [{ id: '$1' }, { operation: { regionIds: ['$1'] } }] });
    expect(validateGeneralImageModelProposal({ proposal: { ...proposal, edit: null } }, { ...request, imageServicesAllowed: false })).toMatchObject({ kind: 'chain', edit: null });
  });

  it('refuses forward, external and dangling references, invalid bounds and unavailable edit capacity', () => {
    const later = (regionIds: string[]) => ({ ...proposal, steps: [segment, { ...invert, operation: { ...invert.operation, regionIds } }] });
    for (const bad of [later(['$2']), later(['region_1']), { ...proposal, edit: { ...proposal.edit, stepId: '$4' } },
      { ...proposal, steps: [{ ...segment, minCoverage: 0.9 }, invert] }, { ...proposal, steps: [{ ...segment, minScore: null }, invert] }]) {
      expect(() => validateGeneralImageModelProposal({ proposal: bad }, request)).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));
    }
    for (const unavailable of [{ regionChainMaxSteps: 1 }, { remainingRegionOperations: 1 }, { planRequired: true }, { shareEvidence: false }, { imageServicesAllowed: false }, { remainingExperiments: 2 }]) {
      expect(() => validateGeneralImageModelProposal({ proposal }, { ...request, ...unavailable })).toThrow(expect.objectContaining({ reason: 'invalid-proposal', detail: expect.stringContaining('not allowed') }));
    }
  });

  it('allows a single-intent chain as plan.initialAction with null requirementIds and enforces the same bounds', () => {
    const initialChain = { ...proposal, edit: { stepId: '$2', prompt: 'Replace the background', requirementIds: null } };
    const planWithChain = {
      kind: 'plan',
      requirements: ['Replace the background while protecting the foreground.'],
      methodRequirements: [],
      summary: 'Segment, invert, and edit in one chained step.',
      initialAction: initialChain,
    };
    const schema = prepareGeneralImageModelContract(request).schema;
    expect(new Ajv().validate(schema, { proposal: planWithChain })).toBe(true);
    expect(new Ajv().validate(prepareGeneralImageModelContract({ ...request, regionChainMaxSteps: undefined }).schema, { proposal: planWithChain })).toBe(false);
    expect(validateGeneralImageModelProposal({ proposal: planWithChain }, request)).toMatchObject({
      kind: 'plan',
      initialAction: { kind: 'chain', steps: [{ id: '$1' }, { operation: { regionIds: ['$1'] } }], edit: { stepId: '$2', prompt: 'Replace the background', requirementIds: [] } },
    });
    expect(() => validateGeneralImageModelProposal({ proposal: planWithChain }, { ...request, imageServicesAllowed: false })).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));
    expect(() => validateGeneralImageModelProposal({ proposal: { ...planWithChain, initialAction: proposal } }, request)).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));
  });
});
