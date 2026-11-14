import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { SAM31_CHECKPOINT_SHA256, SAM31_MAX_TEXT_CHARACTERS, SAM31_MODEL_ID } from '@/lib/segmentation/sam31Protocol';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

const planner: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'label-task', intentEpoch: 0, role: 'planner', routingPolicyId: 'policy', routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000,
  planAllowed: true, goal: 'Recolor the pressure cooker.', assets: [{ id: 'source', name: 'Source', role: 'source', width: 100, height: 100 }], journal: [], previews: [], feedback: '', previousProgram: null,
  shareEvidence: true, remainingInspections: 2, observations: [], userDirections: [], remainingExperiments: 4, imageServicesAllowed: false, maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Recolor the pressure cooker.' }], step: 2, remainingRegionOperations: 3,
  regionCapabilities: [{ modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }, { promptKind: 'text', scoreKind: 'detector-confidence' }] }],
};
const box = [[0.1, 0.1], [0.9, 0.9]];
const prompt = (label: unknown, regionBox: unknown = box) => ({ kind: 'geometric', foreground: [], background: [], box: regionBox, label });
const segment = (label: unknown, regionBox: unknown = box) => ({ kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: prompt(label, regionBox) }, explanation: 'Locate the pot.', zeroMatchFallback: null, requirementIds: null });
const invalid = expect.objectContaining({ reason: 'invalid-proposal' });

describe('a label on a segment box', () => {
  it('is a required nullable string in the one geometric prompt shape, bounded like a text prompt', () => {
    const schema = prepareGeneralImageModelContract(planner).schema as { $defs: { geometricRegionPrompt: { required: string[]; properties: { label: unknown } } } };
    expect(schema.$defs.geometricRegionPrompt.required).toContain('label');
    expect(schema.$defs.geometricRegionPrompt.properties.label).toEqual({ type: ['string', 'null'], minLength: 1, maxLength: SAM31_MAX_TEXT_CHARACTERS });
    const ajv = new Ajv();
    expect(ajv.validate(schema, { proposal: segment('pressure cooker') })).toBe(true);
    expect(ajv.validate(schema, { proposal: segment(null) })).toBe(true);
    expect(ajv.validate(schema, { proposal: segment('x'.repeat(SAM31_MAX_TEXT_CHARACTERS + 1)) })).toBe(false);
    const { label: _label, ...unlabelled } = prompt(null);
    expect(ajv.validate(schema, { proposal: { ...segment(null), operation: { ...segment(null).operation, prompt: unlabelled } } })).toBe(false);
  });
  it('cannot be written on a refinement or a zero-match fallback, so a stray name never costs a refused turn', () => {
    const schema = prepareGeneralImageModelContract(planner).schema;
    const ajv = new Ajv();
    const text = { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'label', exemplarBox: null } };
    const withFallback = (label: unknown) => ({ proposal: { kind: 'region', operation: text, explanation: 'Find the label.', zeroMatchFallback: { modelId: 'sam3.1-multiplex', prompt: prompt(label) }, requirementIds: null } });
    expect(ajv.validate(schema, withFallback(null))).toBe(true);
    expect(ajv.validate(schema, withFallback('label'))).toBe(false);
    const refine = (label: unknown) => ({ proposal: { kind: 'region', operation: { kind: 'refine', regionId: 'region_1_1', prompt: prompt(label) }, explanation: 'Tighten it.', zeroMatchFallback: null, requirementIds: null } });
    expect(ajv.validate(schema, refine(null))).toBe(true);
    expect(ajv.validate(schema, refine('pot'))).toBe(false);
  });
  it('reaches the operation when set and disappears when null, on proposals, plan initial actions and fallbacks', () => {
    expect(validateGeneralImageModelProposal({ proposal: segment('pressure cooker') }, planner)).toMatchObject({ kind: 'region', operation: { prompt: { label: 'pressure cooker' } } });
    expect(validateGeneralImageModelProposal({ proposal: segment(null) }, planner)).toEqual({ kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'geometric', foreground: [], background: [], box } }, explanation: 'Locate the pot.', requirementIds: [] });
    const refine = { kind: 'region', operation: { kind: 'refine', regionId: 'region_1_1', prompt: prompt(null) }, explanation: 'Tighten it.', zeroMatchFallback: null, requirementIds: null };
    expect(validateGeneralImageModelProposal({ proposal: refine }, planner)).toMatchObject({ operation: { kind: 'refine', prompt: { box } } });
    const text = { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'pot', exemplarBox: null } };
    const fallback = { kind: 'region', operation: text, explanation: 'Find the pot.', zeroMatchFallback: { modelId: 'sam3.1-multiplex', prompt: prompt(null) }, requirementIds: null };
    expect(validateGeneralImageModelProposal({ proposal: fallback }, planner)).toMatchObject({ zeroMatchFallback: { prompt: { kind: 'geometric', box } } });
    const { kind: _kind, requirementIds: _ids, ...initialAction } = segment('pot');
    expect(validateGeneralImageModelProposal({ proposal: { kind: 'plan', requirements: ['Recolor the pot.'], methodRequirements: [], summary: 'Select, then recolor.', initialAction: { kind: 'region', ...initialAction } } }, planner)).toMatchObject({ initialAction: { operation: { prompt: { label: 'pot' } } } });
  });
  it('is refused without a box, on a refinement or on a fallback', () => {
    expect(() => validateGeneralImageModelProposal({ proposal: { ...segment('pot', null), operation: { ...segment('pot').operation, prompt: { ...prompt('pot', null), foreground: [[0.5, 0.5]] } } } }, planner)).toThrow(invalid);
    expect(() => validateGeneralImageModelProposal({ proposal: { kind: 'region', operation: { kind: 'refine', regionId: 'region_1_1', prompt: prompt('pot') }, explanation: 'Tighten it.', zeroMatchFallback: null, requirementIds: null } }, planner)).toThrow(invalid);
    const text = { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'pot', exemplarBox: null } };
    expect(() => validateGeneralImageModelProposal({ proposal: { kind: 'region', operation: text, explanation: 'Find the pot.', zeroMatchFallback: { modelId: 'sam3.1-multiplex', prompt: prompt('pot') }, requirementIds: null } }, planner)).toThrow(invalid);
  });
  it('tells the planner when to name a box, what unreliable means and what the union of all instances is', () => {
    const instructions = prepareGeneralImageModelContract(planner).instructions;
    expect(instructions).toContain('When a segment box frames a nameable object, set label to its name');
    expect(instructions).toContain('A region marked unreliable has a scattered boundary and is likely wrong: do not build on it; segment again by name or with a labelled box.');
    expect(instructions).toContain('marked detectionUnion all-instances, is their union and is what all of them means.');
  });
});
