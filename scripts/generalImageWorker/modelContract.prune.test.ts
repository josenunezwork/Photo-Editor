import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';
import { modelText } from './modelContractTestView';

// Planner sizes for this fixture with sam2 regions, before -> after this change (w14 live: repair schema ~51 KB, routine ~28.6 KB):
//   text.format.schema bytes: routine 24,716 -> 15,050 and repair 35,709 -> 26,043 (the 17-branch geometric prompt collapse);
//   instructions characters: 22,455 -> 20,755 with methods in play, 18,650 for a one-off task (remainingMethodCreations 0, no catalog).
const planner: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'prune-task', intentEpoch: 0, role: 'planner', routingPolicyId: 'policy', routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000,
  planAllowed: false, goal: 'Recolor the panel.', assets: [{ id: 'source', name: 'Source', role: 'source', width: 100, height: 100 }], journal: [], previews: [], feedback: '', previousProgram: null,
  shareEvidence: true, remainingInspections: 2, observations: [], userDirections: [], remainingExperiments: 4, imageServicesAllowed: false, maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Recolor the panel.' }], step: 2, remainingRegionOperations: 3,
  regionCapabilities: [{ modelId: 'sam2', scoreModes: [{ promptKind: 'geometric' }] }] as unknown as GeneralImageModelRequest['regionCapabilities'],
};
const segment = (foreground: number, background: number) => ({ proposal: { kind: 'region', explanation: 'Locate the panel.', zeroMatchFallback: null, requirementIds: null, operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam2', prompt: {
  kind: 'geometric', foreground: Array.from({ length: foreground }, () => [0.4, 0.4]), background: Array.from({ length: background }, () => [0.9, 0.9]), box: null, label: null,
} } } });
const METHOD_PARAGRAPH = 'You can create a reusable method only when the task benefits from a repeatable technique.';

describe('pruned planner contract', () => {
  it('offers one geometric prompt shape and leaves the combined 16-point limit to the region protocol', () => {
    const schema = prepareGeneralImageModelContract(planner).schema;
    expect(new Ajv().validate(schema, segment(9, 8))).toBe(true);
    expect(validateGeneralImageModelProposal(segment(8, 8), planner)).toMatchObject({ kind: 'region' });
    expect(validateGeneralImageModelProposal(segment(16, 0), planner)).toMatchObject({ kind: 'region' });
    for (const [foreground, background] of [[9, 8], [1, 16], [17, 0]]) {
      expect(() => validateGeneralImageModelProposal(segment(foreground!, background!), planner)).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));
    }
  });

  it('shows method authoring text only while a method can be created, is loaded or catalogued, or is a requirement', () => {
    const ordinary = { ...planner, remainingMethodCreations: 0 };
    expect(modelText(prepareGeneralImageModelContract(ordinary))).not.toContain(METHOD_PARAGRAPH);
    expect(modelText(prepareGeneralImageModelContract(ordinary))).not.toContain('For native method artifacts');
    expect(modelText(prepareGeneralImageModelContract(ordinary))).toContain('use dictionary keys, never attribute access on context');
    expect(modelText(prepareGeneralImageModelContract(ordinary))).toContain('An ordinary one-off edit need not create a method.');
    for (const shown of [planner, { ...ordinary, remainingMethodCreations: 2 }, { ...ordinary, requirements: [...ordinary.requirements, { id: 'proof-1', text: 'Test the method.', proof: { kind: 'method-tested' as const, visualRequirementIds: ['req-1'] } }] }]) {
      expect(modelText(prepareGeneralImageModelContract(shown))).toContain(METHOD_PARAGRAPH);
    }
    expect(modelText(prepareGeneralImageModelContract({ ...ordinary, methods: [{ methodId: 'm' }] as unknown as GeneralImageModelRequest['methods'] }))).toContain(METHOD_PARAGRAPH);
  });

  it('keeps the model-call capacity guidance to two advisory sentences', () => {
    const text = modelText(prepareGeneralImageModelContract(planner));
    expect(text).toContain('fields are advisory budgets, never reservations');
    expect(text).toContain('Independent review of any candidate needs model capacity after this call');
    expect(text).not.toContain('remainingCriticCallsAfterPlanner');
  });
});
