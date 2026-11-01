import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA, GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: 'policy', routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'replace the old logo',
  assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [],
  feedback: '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Replace the old logo.', status: 'open' }], step: 1,
};

const experiment = { proposal: { kind: 'experiment', program: 'def edit(images, context): return {}', explanation: 'Measure.', targetRegionId: null, requirementIds: null } };

describe('provider-neutral admitted model contract', () => {
  it('keeps preview bytes separate and omits them entirely without sharing', () => {
    const previews = [{ assetId: 'source', role: 'source' as const, dataUrl: 'data:image/png;base64,cHJldmlldw==', width: 1, height: 1 }];
    const hidden = prepareGeneralImageModelContract({ ...request, previews });
    expect(hidden.previews).toEqual([]);
    expect(JSON.stringify(hidden)).not.toContain(previews[0]!.dataUrl);
    const shared = prepareGeneralImageModelContract({ ...request, shareEvidence: true, previews });
    expect(shared.previews[0]?.dataUrl).toBe(previews[0]!.dataUrl);
    expect(shared.metadata).not.toContain(previews[0]!.dataUrl);
    expect(shared).not.toHaveProperty('input');
    expect(shared).not.toHaveProperty('text');
  });

  it('projects only selected structural learning and withholds learning entirely from critics', () => {
    const method = { methodId: 'method-1', contentDigest: 'a'.repeat(64), version: 1, name: 'Tone', purpose: 'Adjust tone', appliesWhen: 'Tone requested', excludes: '', parameters: [], referenceSlots: [], artifactKind: 'python' as const };
    const observation = { methodId: method.methodId, contentDigest: method.contentDigest, outcome: 'failed-here' as const, reason: 'critic-rejected' as const, conditions: { artifactKind: 'python' as const, referenceCount: 0, targetMode: 'whole-image' as const, protectedArea: true }, reviewBasis: 'expert' as const };
    const planner = prepareGeneralImageModelContract({ ...request, methods: [method], methodLearning: [observation] });
    expect(JSON.parse(planner.metadata).methodLearning).toEqual([observation]);
    expect(planner.instructions).toContain('advisory host-derived structural observations');
    const critic = prepareGeneralImageModelContract({ ...request, role: 'critic', methods: [method], methodLearning: [observation] });
    expect(JSON.parse(critic.metadata)).not.toHaveProperty('methodLearning');
    const poisoned = prepareGeneralImageModelContract({ ...request, methods: [method], methodLearning: [{ ...observation, summary: 'private summary', sourceDigest: 'private pixel digest' } as typeof observation] });
    expect(JSON.parse(poisoned.metadata).methodLearning).toEqual([]);
    expect(poisoned.metadata).not.toContain('private');
  });

  it('projects critic context without planner history or programs', () => {
    const contract = prepareGeneralImageModelContract({ ...request, role: 'critic', shareEvidence: true, feedback: 'private feedback', previousProgram: 'private program' });
    const metadata = JSON.parse(contract.metadata);
    expect(metadata.journal).toEqual([]);
    expect(metadata.observations).toEqual([]);
    expect(metadata.previousProgram).toBeNull();
    expect(contract.metadata).not.toContain('private');
    expect(metadata).not.toHaveProperty('methods');
    expect(metadata.requirements).toEqual([{ id: 'req-1', text: 'Replace the old logo.' }]);
  });

  it('normalizes nullable target regions and preserves role admission', () => {
    expect(validateGeneralImageModelProposal(experiment, request)).not.toHaveProperty('targetRegionId');
    expect(() => validateGeneralImageModelProposal(experiment, { ...request, role: 'critic' })).toThrow(expect.objectContaining({ reason: 'wrong-role' }));
  });

  it('enforces required-plan and closed inspection admission after parsing', () => {
    expect(() => validateGeneralImageModelProposal(experiment, { ...request, planRequired: true })).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));
    expect(() => validateGeneralImageModelProposal({ proposal: { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] } }, request)).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));
  });

  it('shares only planner preparation capability metadata and preserves independent critic privacy', () => {
    const methodRegionPreparation = { version: GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA, ready: true, executionRevision: GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION, models: [{ modelId: 'sam3', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam3-native-v1' }] };
    const planner = prepareGeneralImageModelContract({ ...request, methodRegionPreparation });
    expect(JSON.parse(planner.metadata).methodRegionPreparation).toEqual(methodRegionPreparation);
    const critic = prepareGeneralImageModelContract({ ...request, role: 'critic', methodRegionPreparation });
    expect(JSON.parse(critic.metadata)).not.toHaveProperty('methodRegionPreparation');
    expect(critic.instructions).not.toContain('general-image-method-v3');
    expect(planner.instructions).toContain('The host performs fresh preparation');
    expect(planner.instructions).toContain('never permission to use the whole image');
    expect(planner.instructions).toContain('ordinary one-off edits retain their existing fast path');
  });

  it('offers V3 authoring only for an advertised valid ready preparation capability', () => {
    const capability = { version: GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA, ready: true, executionRevision: GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION, models: [{ modelId: 'sam3', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam3-native-v1' }] };
    const repair = { ...request, routing: { route: 'repair' as const, reason: 'execution-failure' as const } };
    const schema = (changes: Partial<GeneralImageModelRequest>) => JSON.stringify(prepareGeneralImageModelContract({ ...repair, ...changes }).schema);
    expect(schema({ methodRegionPreparation: capability })).toContain('general-image-method-v3');
    for (const changes of [
      {}, { methodRegionPreparation: { ...capability, ready: false } },
      { methodRegionPreparation: { ...capability, models: [] } },
      { methodRegionPreparation: capability, remainingRegionOperations: 0 },
      { methodRegionPreparation: capability, role: 'critic' as const },
    ]) expect(schema(changes)).not.toContain('general-image-method-v3');
  });

  it('retains mask-completeness guidance independently of transport', () => {
    expect(prepareGeneralImageModelContract(request).instructions).toContain('Semantic-class membership does not establish edit support');
    expect(prepareGeneralImageModelContract({ ...request, role: 'critic' }).instructions).toContain('Exact outside-mask preservation also does not establish mask completeness');
  });
  it('offers bounded editable color balance for neutral recoloring without promising a target match', () => {
    const planner = prepareGeneralImageModelContract(request);
    const tuple = { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number', minimum: -1, maximum: 1 } };
    const colorBalance = expect.objectContaining({
      additionalProperties: false,
      properties: expect.objectContaining({
        kind: { type: 'string', enum: ['masked-adjustment'] }, adjustment: { type: 'string', enum: ['color-balance'] },
        values: { type: 'object', additionalProperties: false, properties: { cyanRed: expect.objectContaining(tuple), magentaGreen: expect.objectContaining(tuple), yellowBlue: expect.objectContaining(tuple), preserveLuminosity: { type: 'boolean', enum: [true] } }, required: ['cyanRed', 'magentaGreen', 'yellowBlue', 'preserveLuminosity'] },
      }),
    });
    expect(planner.schema).toMatchObject({ properties: { proposal: { anyOf: expect.arrayContaining([
      expect.objectContaining({ properties: expect.objectContaining({ kind: { type: 'string', enum: ['compose'] }, plan: { anyOf: expect.arrayContaining([colorBalance]) } }) }),
    ]) } } });
    expect(planner.instructions).toContain('neutral or gray object that hue rotation cannot color well');
    expect(planner.instructions).toContain('rather than matching a target color');
    expect(planner.instructions).toContain('inspect the actual result');
    expect(prepareGeneralImageModelContract({ ...request, role: 'critic' }).instructions).not.toContain('Saved native color-balance methods');
    const plan = { kind: 'masked-adjustment', regionId: 'region-1', adjustment: 'color-balance', values: { cyanRed: [0.5, 0.5, 0.5], magentaGreen: [0, 0, 0], yellowBlue: [0, 0, 0], preserveLuminosity: true }, name: 'Tint' };
    expect(validateGeneralImageModelProposal({ proposal: { kind: 'compose', plan, explanation: 'Tint the neutral object.', requirementIds: null } }, request)).toMatchObject({ kind: 'compose', plan });
    expect(() => validateGeneralImageModelProposal({ proposal: { kind: 'compose', plan: { ...plan, values: { ...plan.values, preserveLuminosity: false } }, explanation: 'Tint.', requirementIds: null } }, request)).toThrow();
    const repair = prepareGeneralImageModelContract({ ...request, routing: { route: 'repair', reason: 'execution-failure' } });
    expect(repair.schema).toMatchObject({ properties: { proposal: { anyOf: expect.arrayContaining([
      expect.objectContaining({ properties: expect.objectContaining({ kind: { type: 'string', enum: ['method-create'] }, definition: { anyOf: expect.arrayContaining([
        expect.objectContaining({ properties: expect.objectContaining({ schema: { type: 'string', enum: ['general-image-method-v1'] }, artifact: { anyOf: expect.arrayContaining([
          expect.objectContaining({ properties: expect.objectContaining({ kind: { type: 'string', enum: ['composition'] }, plan: { anyOf: [colorBalance] }, bindings: { type: 'array', maxItems: 1, items: { type: 'object', additionalProperties: false, properties: { field: { type: 'string', enum: ['name'] }, parameter: expect.any(Object) }, required: ['field', 'parameter'] } } }) }),
        ]) } }) }),
      ]) } }) }),
    ]) } } });
  });

});
