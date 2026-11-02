import { createGeneralImageSupportSetFixture } from '@/test/generalImageSupportSetFixture';
import { generalImageMethodMetadata } from '@/lib/automation/generalImage/methodProtocol';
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
  it('admits V5 creation only with exact capability, source-only sharing and fresh worst-case capacity', async () => {
    const { version, capability } = await createGeneralImageSupportSetFixture();
    const ready = { ...request, shareEvidence: true, methodSupportSet: capability, remainingRegionOperations: 8, routing: { route: 'repair' as const, reason: 'method-development' as const } };
    const create = { proposal: { kind: 'method-create', definition: version.definition, invocation: { parameters: [], referenceBindings: [] }, parentDigest: null, explanation: 'Use ordered complete groups', requirementIds: ['req-1'] } };
    expect(validateGeneralImageModelProposal(create, ready).kind).toBe('method-create');
    expect(JSON.stringify(prepareGeneralImageModelContract(ready).schema)).toContain('general-image-method-v5');
    expect(JSON.parse(prepareGeneralImageModelContract(ready).metadata).methodSupportSet).toEqual(capability);
    for (const changes of [{ methodSupportSet: undefined }, { remainingRegionOperations: 0 }, { remainingRegionOperations: 1 }, { shareEvidence: false }, { assets: [...request.assets, { id: 'reference', name: 'reference', role: 'reference' as const, width: 1, height: 1 }] }]) expect(() => validateGeneralImageModelProposal(create, { ...ready, ...changes })).toThrow();
    const critic = prepareGeneralImageModelContract({ ...ready, role: 'critic' });
    expect(JSON.parse(critic.metadata)).not.toHaveProperty('methodSupportSet');
    expect(JSON.stringify(critic.schema)).not.toContain('general-image-method-v5');
  });
  it('keeps an existing V5 method-use grammatical at zero operations for a private memo check', async () => {
    const { version, capability } = await createGeneralImageSupportSetFixture();
    const ready = { ...request, shareEvidence: true, methodSupportSet: capability, remainingRegionOperations: 0, methods: [generalImageMethodMetadata(version)] };
    const use = { proposal: { kind: 'method-use', methodId: version.methodId, contentDigest: version.contentDigest, invocation: { parameters: [], referenceBindings: [] }, requirementIds: ['req-1'] } };
    expect(validateGeneralImageModelProposal(use, ready).kind).toBe('method-use');
    expect(() => validateGeneralImageModelProposal({ proposal: { ...use.proposal, invocation: { ...use.proposal.invocation, targetRegionId: 'old-handle' } } }, ready)).toThrow();
    expect(() => validateGeneralImageModelProposal(use, { ...ready, methodSupportSet: undefined })).toThrow();
  });

  it('offers only the closed CURRENT meaning when working input is admitted and keeps local review provenance private', () => {
    const working = { ...request, shareEvidence: true, imageServicesAllowed: true, imageService: { provider: 'service', model: 'image', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, workingInput: { version: 'general-image-working-input-v1' as const, ready: true } };
    const contract = prepareGeneralImageModelContract(working);
    expect(JSON.parse(contract.metadata).imageEditInput).toEqual({ sourceAssetId: 'CURRENT', meaning: 'host-resolved accepted working result', usesOriginalTaskMask: true });
    expect(contract.instructions).toContain('The trusted host chooses the actual current accepted pixels');
    const proposal = { proposal: { kind: 'image-edit', prompt: 'Add the second edit while keeping the first', sourceAssetId: 'CURRENT', maskAssetId: null, explanation: 'Continue the accepted result', targetRegionId: null, requirementIds: null } };
    expect(validateGeneralImageModelProposal(proposal, working)).toMatchObject({ kind: 'image-edit', sourceAssetId: 'CURRENT' });
    for (const changed of [{ ...working, workingInput: undefined }, { ...working, shareEvidence: false }, { ...working, assets: [...working.assets, { id: 'ref', name: 'ref', role: 'reference' as const, width: 1, height: 1 }] }]) expect(() => validateGeneralImageModelProposal(proposal, changed)).toThrow();
    expect(() => validateGeneralImageModelProposal({ proposal: { ...proposal.proposal, sourceAssetId: 'candidate-123' } }, working)).toThrow();
    expect(() => validateGeneralImageModelProposal({ proposal: { ...proposal.proposal, targetRegionId: 'original-sam' } }, working)).toThrow();
    const critic = prepareGeneralImageModelContract({ ...working, role: 'critic', workingReview: { outputId: 'private-output', scopeDigest: 'a'.repeat(64), candidate: { width: 1, height: 1, rgbaBase64: 'cHJpdmF0ZQ==' } } });
    expect(critic.metadata).not.toContain('private-output'); expect(critic.metadata).not.toContain('cHJpdmF0ZQ==');
    expect(JSON.parse(critic.metadata)).not.toHaveProperty('imageEditInput');
  });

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


describe('prepared-reference method provider admission', () => {
  const capability = { version: 'general-image-method-prepared-reference-v1' as const, executionRevision: 'sam-source-reference-preparation-v1' as const, ready: true, models: [{ modelId: 'sam3', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam3-native-v1' }] };
  const reference = { id: 'logo', name: 'Reference', role: 'reference' as const, width: 1, height: 1 };
  const ready = { ...request, shareEvidence: true, assets: [...request.assets, reference], routing: { route: 'repair' as const, reason: 'method-development' as const }, methodPreparedReference: capability };
  const prepared = (changes: Partial<GeneralImageModelRequest> = {}) => prepareGeneralImageModelContract({ ...ready, ...changes });
  it('offers one required reference slot and Python only with source SAM', () => {
    const schema = prepared().schema;
    const variants: Record<string, unknown>[] = [];
    const visit = (value: unknown): void => { if (!value || typeof value !== 'object') return; if (JSON.stringify((value as { properties?: { schema?: unknown } }).properties?.schema) === JSON.stringify({ type: 'string', enum: ['general-image-method-v4'] })) variants.push(value as Record<string, unknown>); for (const child of Object.values(value)) visit(child); };
    visit(schema);
    expect(variants).toHaveLength(1);
    const properties = variants[0]!.properties as Record<string, unknown>;
    expect(properties.referenceSlots).toMatchObject({ minItems: 1, maxItems: 1, items: { properties: { required: { enum: [true] } } } });
    expect(properties.artifact).toMatchObject({ properties: { kind: { enum: ['python'] } } });
    expect(prepared().instructions).toContain('SAM segments only the source, never the reference');
    expect(prepared().instructions).toContain('not prequalified');
  });
  it('requires sharing, one admitted reference, operations and ready capability', () => {
    for (const changes of [{ shareEvidence: false }, { assets: request.assets }, { assets: [...ready.assets, { ...reference, id: 'other' }] }, { remainingRegionOperations: 0 }, { methodPreparedReference: { ...capability, ready: false } }, { methodPreparedReference: { ...capability, models: [] } }, { role: 'critic' as const }]) {
      const contract = prepared(changes);
      expect(JSON.stringify(contract.schema)).not.toContain('general-image-method-v4');
      expect(contract.instructions).not.toContain('general-image-method-v4');
    }
  });
  it('refuses V4 use without current sharing, capability or exact reference binding', () => {
    const method = { methodId: 'prepared', version: 1, contentDigest: 'b'.repeat(64), schema: 'general-image-method-v4' as const, name: 'Logo', purpose: 'Replace logo', appliesWhen: 'A visible logo', excludes: '', parameters: [], referenceSlots: [{ name: 'logo', required: true }], artifactKind: 'python' as const };
    const use = { proposal: { kind: 'method-use', methodId: method.methodId, contentDigest: method.contentDigest, invocation: { parameters: [], referenceBindings: [{ name: 'logo', assetId: reference.id }] }, requirementIds: ['req-1'] } };
    const input = { ...ready, methods: [method] };
    expect(validateGeneralImageModelProposal(use, input).kind).toBe('method-use');
    for (const changes of [{ shareEvidence: false }, { remainingRegionOperations: 0 }, { methodPreparedReference: undefined }, { assets: request.assets }]) expect(() => validateGeneralImageModelProposal(use, { ...input, ...changes })).toThrow();
    expect(() => validateGeneralImageModelProposal({ proposal: { ...use.proposal, invocation: { ...use.proposal.invocation, referenceBindings: [{ name: 'logo', assetId: 'invented' }] } } }, input)).toThrow();
  });
  it('keeps legacy output byte-identical when the new capability is absent', () => {
    const baseline = prepareGeneralImageModelContract(request);
    expect(prepareGeneralImageModelContract({ ...request, methodPreparedReference: undefined })).toEqual(baseline);
    expect(JSON.parse(baseline.metadata)).not.toHaveProperty('methodPreparedReference');
    const critic = prepared({ role: 'critic' });
    expect(JSON.parse(critic.metadata)).not.toHaveProperty('methodPreparedReference');
  });
});


describe('reference restoration correspondence guidance', () => {
  it('distinguishes aligned structure from identical dimensions and input identity', () => {
    const planner = prepareGeneralImageModelContract(request).instructions;
    expect(planner).toContain('verify that the current source and reference object boundaries correspond');
    expect(planner).toContain('equal dimensions and valid input identities alone do not establish spatial correspondence');
    expect(planner).toContain('structure-preserving appearance adjustment on the current candidate');
    expect(planner).toContain('Inspect boundary seams and preserved texture, trim and material details');
  });
  it('keeps exact protection distinct from semantic alignment and edge quality', () => {
    const critic = prepareGeneralImageModelContract({ ...request, role: 'critic' }).instructions;
    expect(critic).toContain('selected-byte reference equality do not establish semantic alignment or edge quality');
    expect(critic).toContain('Inspect boundary seams and preserved material details');
  });
});


describe('provider-private source comparison', () => {
  const critic = { ...request, role: 'critic' as const };
  const row = { requirementId: 'req-1', sourceObservation: 'Original edges and surface detail are visible.', candidateObservation: 'Requested change is visible with matching detail.', result: 'met' };
  const comparison = { revision: 'source-comparison-v2', reviewScope: 'individual-item', edgeEvidence: 'sufficient', requirements: [row], preservation: { sourceLandmarks: ['Visible contour and material detail'], candidateDifferences: ['Appearance changed; contour retained'], result: 'preserved' } };
  const critique = { kind: 'critique', verdict: 'accept', summary: 'Compared.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [], sourceComparison: comparison };
  const review = (proposal = critique) => validateGeneralImageModelProposal({ proposal }, critic);
  it('requires request-bound bounded rows and strips private observations', () => {
    expect(review()).toMatchObject({ kind: 'critique', verdict: 'accept' });
    expect(review()).not.toHaveProperty('sourceComparison');
    for (const requirements of [[], [row, row], [{ ...row, requirementId: 'invented' }], [{ ...row, sourceObservation: '' }]]) expect(() => review({ ...critique, sourceComparison: { ...comparison, requirements } })).toThrow();
    expect(() => review({ ...critique, sourceComparison: { ...comparison, revision: 'unknown' } })).toThrow();
    expect(() => validateGeneralImageModelProposal({ proposal: { ...critique, sourceComparison: undefined } }, critic)).toThrow();
  });
  it('downgrades contradictions and unclear evidence without an extra call', () => {
    expect(review({ ...critique, sourceComparison: { ...comparison, requirements: [{ ...row, result: 'unmet' }] } })).toMatchObject({ verdict: 'uncertain', uncertainReason: 'insufficient-evidence' });
    expect(review({ ...critique, sourceComparison: { ...comparison, preservation: { ...comparison.preservation, result: 'unclear' } } })).toMatchObject({ verdict: 'uncertain', metRequirementIds: [] });
  });
  it('treats null canonical attribution conflicting with structured satisfaction as uncertain', () => {
    expect(validateGeneralImageModelProposal({ proposal: { ...critique, metRequirementIds: null, unmetRequirementIds: null } }, critic)).toMatchObject({ verdict: 'uncertain', uncertainReason: 'insufficient-evidence', metRequirementIds: ['req-1'], unmetRequirementIds: [] });
  });
  it('keeps group and unresolved edge judgments at triage without met claims', () => {
    for (const change of [{ reviewScope: 'sheet-triage' }, { reviewScope: 'unclear' }, { edgeEvidence: 'insufficient' }]) {
      expect(review({ ...critique, sourceComparison: { ...comparison, ...change } })).toMatchObject({ verdict: 'uncertain', uncertainReason: 'insufficient-evidence', metRequirementIds: [] });
    }
  });
  it('keeps reported regressions at triage when individual evidence is limited', () => {
    for (const change of [{ reviewScope: 'sheet-triage' }, { reviewScope: 'unclear' }, { edgeEvidence: 'insufficient' }]) {
      expect(review({ ...critique, sourceComparison: { ...comparison, ...change, preservation: { ...comparison.preservation, result: 'regressed', candidateDifferences: ['A possible source contour change needs individual inspection.'] } } })).toMatchObject({ verdict: 'uncertain', uncertainReason: 'insufficient-evidence', metRequirementIds: [] });
    }
  });
  it('rejects old private revisions and invalid scope or edge declarations', () => {
    for (const change of [{ revision: 'source-comparison-v1' }, { reviewScope: 'whole-job' }, { edgeEvidence: 'exact-bytes' }]) expect(() => review({ ...critique, sourceComparison: { ...comparison, ...change } })).toThrow();
  });
  it('requires source-first goal-relative inventory and applicable edge inspection guidance', () => {
    const contract = prepareGeneralImageModelContract(critic);
    expect(contract.instructions).toContain('First inventory concrete source-visible elements relevant to the goal');
    expect(contract.instructions).toContain('intentional removal, replacement or relocation is not itself a preservation failure');
    expect(contract.instructions).toContain('Group/contact-sheet review is triage only');
    expect(contract.instructions).toContain('not-applicable cannot excuse actual compositing edges');
    expect(JSON.stringify(contract.schema)).toContain('source-comparison-v2');
    expect(JSON.stringify(prepareGeneralImageModelContract(request).schema)).not.toContain('source-comparison-v2');
  });
  it('retains consistent partial-progress acceptance with preservation', () => {
    const partial = { ...critique, metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'], sourceComparison: { ...comparison, requirements: [row, { ...row, requirementId: 'req-2', candidateObservation: 'Second requested change is not yet visible.', result: 'unmet' }] } };
    expect(validateGeneralImageModelProposal({ proposal: partial }, { ...critic, requirements: [...critic.requirements, { id: 'req-2', text: 'Preserve another visible detail.' }] })).toMatchObject({ verdict: 'accept', metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] });
  });
  it('forces preservation regressions to revise with a concrete issue', () => {
    expect(review({ ...critique, sourceComparison: { ...comparison, preservation: { ...comparison.preservation, result: 'regressed', candidateDifferences: ['A source contour is displaced.'] } } })).toMatchObject({ verdict: 'revise', issues: ['A source contour is displaced.'], metRequirementIds: [] });
  });
  it('keeps inspection unchanged and allows explained intentional geometry changes', () => {
    const inspect = { proposal: { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] } };
    expect(validateGeneralImageModelProposal(inspect, { ...critic, shareEvidence: true }).kind).toBe('inspect');
    expect(review({ ...critique, sourceComparison: { ...comparison, edgeEvidence: 'not-applicable', preservation: { sourceLandmarks: ['Original position before requested relocation'], candidateDifferences: ['Requested relocation changes position intentionally'], result: 'not-applicable' } } })).toMatchObject({ verdict: 'accept' });
  });
});
