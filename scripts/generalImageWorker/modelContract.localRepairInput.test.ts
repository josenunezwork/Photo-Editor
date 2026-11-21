import { describe, expect, it } from 'vitest';
import { isRecord } from '@/lib/guards';
import { generalImageMethodMetadata } from '@/lib/automation/generalImage/methodProtocol';
import { createGeneralImageSupportSetFixture } from '@/test/generalImageSupportSetFixture';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID } from '@/lib/automation/generalImage/localRepairInputTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';
import { modelMetadata, modelMetadataText, modelText } from './modelContractTestView';

const source = { id: 'source', name: 'Source', role: 'source' as const, width: 800, height: 400 };
const preview = { assetId: 'source', role: 'source' as const, width: 512, height: 256, dataUrl: 'data:image/png;base64,c291cmNl' };
const repairPreview = { ...preview, assetId: 'REPAIR', role: 'candidate' as const, dataUrl: 'data:image/png;base64,cmVwYWly' };
const parentPreview = { ...preview, assetId: GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID, role: 'reference' as const, dataUrl: 'data:image/png;base64,cGFyZW50' };
const hint = { version: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, sourceAssetId: 'REPAIR' as const, parentAssetId: 'source' as const, verdict: 'revise' as const, summary: 'private prior verdict summary', issues: ['private prior review issue'] };
const base: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-local', intentEpoch: 0, role: 'planner', routingPolicyId: 'policy', routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 100,
  planAllowed: false, goal: 'Correct the contact edge while preserving the object and useful setting.', assets: [source], journal: [], previews: [preview], feedback: '', previousProgram: null,
  shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], remainingExperiments: 4, imageServicesAllowed: false, maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Correct the contact edge.', status: 'open' }], step: 1,
};
const ready: GeneralImageModelRequest = { ...base, localRepairInput: hint, previews: [preview, repairPreview] };
const ordinary = { proposal: { kind: 'experiment', program: 'def edit(images, context): return images[context["sourceAssetId"]].copy()', explanation: 'Apply a suitable local correction.', targetRegionId: null, requirementIds: ['req-1'] } };
const integrate = { proposal: { ...ordinary.proposal, input: 'repair-integration' } };

function variants(schema: Record<string, unknown>): readonly unknown[] {
  const properties = schema.properties;
  return isRecord(properties) && isRecord(properties.proposal) && Array.isArray(properties.proposal.anyOf) ? properties.proposal.anyOf : [];
}
function experimentSchema(value: unknown): value is Record<string, unknown> & { properties: Record<string, unknown> } {
  return isRecord(value) && isRecord(value.properties) && isRecord(value.properties.kind) && Array.isArray(value.properties.kind.enum) && value.properties.kind.enum[0] === 'experiment';
}
function integrationSchemas(request: GeneralImageModelRequest): readonly unknown[] {
  return variants(prepareGeneralImageModelContract(request).schema).filter(value => experimentSchema(value) && Object.hasOwn(value.properties, 'input'));
}

function unavailable(request: GeneralImageModelRequest): void {
  const contract = prepareGeneralImageModelContract(request), metadata = modelMetadata(contract);
  expect(integrationSchemas(request)).toEqual([]);
  expect(metadata).not.toHaveProperty('localRepairInput');
  expect(contract.previews.map(item => JSON.parse(item.metadata).assetId)).not.toContain('REPAIR');
  expect(contract.previews.map(item => JSON.parse(item.metadata).assetId)).not.toContain(GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID);
  expect(metadata.inspectionAssetIds).not.toContain('REPAIR');
  expect(metadata.inspectionAssetIds).not.toContain(GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID);
  expect(() => validateGeneralImageModelProposal(integrate, request)).toThrow();
}

describe('reviewed local repair integration model contract', () => {
  it.each(['source', GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID] as const)('describes actual %s parent arrays and admits only the closed experiment selector', parentAssetId => {
    const request = { ...ready, localRepairInput: { ...hint, parentAssetId }, previews: [...ready.previews, ...(parentAssetId === 'source' ? [] : [parentPreview])] };
    const contract = prepareGeneralImageModelContract(request), metadata = modelMetadata(contract);
    expect(metadata.localRepairInput).toEqual({ ...hint, parentAssetId, accepted: false, incumbent: false });
    const withFindings = {
      ...request,
      localRepairInput: {
        ...hint,
        parentAssetId,
        findings: [{ category: 'texture', severity: 'minor' as const, bbox: [0.1, 0.2, 0.3, 0.4] as const, pixelBox: [80, 80, 320, 240] as const, observation: 'Faint ghost outline.' }],
      },
    };
    expect(modelMetadata(prepareGeneralImageModelContract(withFindings)).localRepairInput.findings).toEqual(withFindings.localRepairInput.findings);
    expect(metadata.experimentContract.context.sourceAssetId).toBe('source');
    expect(metadata.goal).toBe(base.goal); expect(metadata.requirements).toEqual(base.requirements);
    expect(modelText(contract)).toContain('useful but unaccepted canonically reviewed REVISE proposal');
    expect(modelText(contract)).toContain('images["REPAIR"]');
    expect(modelText(contract)).toContain('images[context["sourceAssetId"]]');
    expect(modelText(contract)).toContain('images["REPAIR_PARENT"]');
    expect(modelText(contract)).toContain('no duplicate ORIGINAL array');
    expect(modelText(contract)).toContain('without a fixed repair recipe');
    expect(modelText(contract)).toContain('Do not invent masks');
    expect(modelText(contract)).toContain('fresh independent expert review and explicit Keep');
    expect(modelText(contract)).toContain('no image call or allowance');
    expect(validateGeneralImageModelProposal(integrate, request)).toMatchObject({ kind: 'experiment', input: 'repair-integration' });
    expect(validateGeneralImageModelProposal({ proposal: { ...integrate.proposal, repairScope: 'full-mask' } }, request)).toMatchObject({ kind: 'experiment', input: 'repair-integration', repairScope: 'full-mask' });
    const schemas = integrationSchemas(request); expect(schemas).toHaveLength(2);
    expect(schemas[0]).toMatchObject({ additionalProperties: false, properties: { input: { type: 'string', enum: ['repair-integration'] }, targetRegionId: { type: 'null' } } });
    expect(schemas[0]).toHaveProperty('required', ['kind', 'program', 'explanation', 'targetRegionId', 'requirementIds', 'input']);
    expect(schemas[1]).toMatchObject({ additionalProperties: false, properties: { input: { type: 'string', enum: ['repair-integration'] }, repairScope: { type: 'string', enum: ['finding-boxes', 'full-mask'] }, targetRegionId: { type: 'null' } } });
    expect(JSON.stringify(schemas)).not.toMatch(/activationId|outputId|parentId|rgbaBase64|modelId|scopeDigest/);
  });

  it('leaves ordinary experiment schemas and proposals unchanged for old and enabled peers', () => {
    const previous = variants(prepareGeneralImageModelContract(base).schema), enabled = variants(prepareGeneralImageModelContract(ready).schema);
    const oldExperiment = previous.filter(experimentSchema), newExperiment = enabled.filter(value => experimentSchema(value) && !Object.hasOwn(value.properties, 'input'));
    expect(newExperiment).toEqual(oldExperiment); expect(oldExperiment).toHaveLength(1);
    expect(validateGeneralImageModelProposal(ordinary, ready)).toEqual(validateGeneralImageModelProposal(ordinary, base));
    expect(validateGeneralImageModelProposal(ordinary, base)).not.toHaveProperty('input');
    unavailable(base);
  });

  it('requires local context independently of optional image recipient readiness or remaining image spend', () => {
    for (const changes of [{ imageServicesAllowed: false, imageService: undefined, maxImageCostMicros: 0 }, { imageServicesAllowed: true, imageService: undefined, maxImageCostMicros: 0 }, { imageServicesAllowed: true, imageService: { provider: 'service', model: 'image', executionRevision: 'fixed', maxCostMicrosPerCall: 1000 }, maxImageCostMicros: 1 }]) {
      const request = { ...ready, ...changes };
      expect(integrationSchemas(request)).toHaveLength(2);
      expect(validateGeneralImageModelProposal(integrate, request)).toMatchObject({ input: 'repair-integration' });
    }
    const nativeCapability = { version: 'general-image-native-adjustment-step-v1' as const, bases: ['CURRENT' as const], remainingOperations: 4 };
    expect(integrationSchemas({ ...ready, nativeAdjustmentStep: nativeCapability })).toHaveLength(2);
  });

  it('requires a valid current planning hint and matching full proposal preview before offering local integration', () => {
    const changes: readonly Partial<GeneralImageModelRequest>[] = [
      { localRepairInput: undefined }, { localRepairInput: { ...hint, summary: '' } }, { localRepairInput: { ...hint, issues: ['x'.repeat(2001)] } },
      { shareEvidence: false }, { previews: [preview] }, { previews: [repairPreview] }, { previews: [preview, preview, repairPreview] }, { previews: [preview, repairPreview, repairPreview] },
      { previews: [preview, { ...repairPreview, role: 'reference' }] }, { previews: [preview, { ...repairPreview, width: 511 }] },
      { previews: [preview, { ...repairPreview, dataUrl: 'https://unreviewed.invalid/image.png' }] },
      { previews: [preview, { ...repairPreview, crop: { x: 0, y: 0, width: 512, height: 256, sourceWidth: 800, sourceHeight: 400 } }] },
    ];
    for (const change of changes) unavailable({ ...ready, ...change });
    const rawHints = [{ ...hint, parentAssetId: 'candidate-123' }, { ...hint, activationId: 'private-activation' }, { ...hint, pixels: 'unadmitted-pixels' }, { ...hint, verdict: 'accept' }];
    for (const localRepairInput of rawHints) unavailable({ ...ready, ...{ localRepairInput } } as GeneralImageModelRequest);
  });

  it('requires the declared registered parent preview rather than an arbitrary reference or source substitute', () => {
    const registered = { ...ready, localRepairInput: { ...hint, parentAssetId: GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID } };
    for (const previews of [ready.previews, [...ready.previews, { ...parentPreview, role: 'candidate' as const }], [...ready.previews, { ...parentPreview, height: 255 }], [...ready.previews, parentPreview, parentPreview]]) unavailable({ ...registered, previews });
    unavailable({ ...ready, assets: [{ ...source, id: 'other-source' }] });
    expect(prepareGeneralImageModelContract({ ...ready, previews: [...ready.previews, parentPreview] }).previews).toHaveLength(2);
  });

  it('retains inert method catalog and learning context while keeping integration an ordinary experiment', async () => {
    const { version } = await createGeneralImageSupportSetFixture();
    const method = generalImageMethodMetadata(version);
    const observation = { methodId: method.methodId, contentDigest: method.contentDigest, outcome: 'failed-here' as const, reason: 'critic-rejected' as const, conditions: { artifactKind: 'python' as const, referenceCount: 0, targetMode: 'whole-image' as const, protectedArea: true }, reviewBasis: 'expert' as const };
    for (const methodLearning of [[], [observation]]) {
      const request = { ...ready, methods: [method], methodLearning };
      const metadata = modelMetadata(prepareGeneralImageModelContract(request));
      expect(metadata.methods).toEqual([method]);
      expect(metadata.methodLearning).toEqual(methodLearning);
      expect(integrationSchemas(request)).toHaveLength(2);
      expect(validateGeneralImageModelProposal(integrate, request)).toMatchObject({ kind: 'experiment', input: 'repair-integration' });
      unavailable({ ...request, loadedMethod: version });
      expect(() => validateGeneralImageModelProposal({ proposal: { kind: 'method-use', methodId: method.methodId, contentDigest: method.contentDigest, invocation: { parameters: [], referenceBindings: [] }, requirementIds: ['req-1'], input: 'repair-integration' } }, request)).toThrow();
    }
  });

  it('excludes active method/proof, external reference, collection and native composition contexts', async () => {
    const { version } = await createGeneralImageSupportSetFixture();
    const changes: readonly Partial<GeneralImageModelRequest>[] = [
      { loadedMethod: version }, { planRequired: true },
      { requirements: [{ ...base.requirements[0]!, proof: { kind: 'method-tested', visualRequirementIds: ['req-1'] } }] },
      { assets: [...base.assets, { ...source, id: 'reference', role: 'reference' }] },
      { collectionBinding: { collectionId: 'collection', manifestDigest: 'a'.repeat(64), admissionId: 'admission', executionEpoch: 1, memberId: 'member', attemptId: 'attempt', candidatePixelDigest: 'b'.repeat(64) } },
      { browserCompositionEvidence: { kind: 'source-cutout', sourceSha256: 'a'.repeat(64), candidateSha256: 'b'.repeat(64), editable: true } },
    ];
    for (const change of changes) unavailable({ ...ready, ...change });
  });

  it('refuses region overrides and model-chosen selectors, lineage or mask payloads', () => {
    for (const change of [{ targetRegionId: 'original-sam' }, { input: 'REPAIR' }, { input: 'repair-integration', candidateId: 'invented' }, { activationId: 'invented' }, { parentAssetId: 'invented' }, { pixels: 'invented' }, { maskAssetId: 'invented' }, { modelId: 'invented' }]) expect(() => validateGeneralImageModelProposal({ proposal: { ...integrate.proposal, ...change } }, ready)).toThrow();
    expect(() => validateGeneralImageModelProposal(integrate, { ...ready, planRequired: true })).toThrow();
  });

  it('shares admitted proposal and parent aliases only for bounded planner inspection', () => {
    const request = { ...ready, localRepairInput: { ...hint, parentAssetId: GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID }, previews: [...ready.previews, parentPreview] };
    for (const assetId of ['REPAIR', GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID]) {
      const inspect = { proposal: { kind: 'inspect', views: [{ assetId, rect: { x: 0, y: 0, width: 100, height: 100 } }] } };
      expect(validateGeneralImageModelProposal(inspect, request)).toMatchObject({ kind: 'inspect' });
      expect(() => validateGeneralImageModelProposal(inspect, { ...request, remainingInspections: 0 })).toThrow();
      expect(() => validateGeneralImageModelProposal(inspect, { ...request, localRepairInput: undefined })).toThrow();
    }
  });

  it('keeps localized quality evidence ORIGINAL-to-final and refuses a reserved parent as source or result', () => {
    const previews = [preview, { ...repairPreview, assetId: 'final' }];
    const context: GeneralImageQualityReviewContext = {
      version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, taskId: base.taskId, intentEpoch: base.intentEpoch, reviewUnitId: 'review', sourceSha256: 'a'.repeat(64), candidateSha256: 'b'.repeat(64),
      sourceWidth: source.width, sourceHeight: source.height, detailAvailability: 'unavailable', viewSetDigest: 'c'.repeat(64),
      views: previews.map((item, previewIndex) => ({ viewId: `view-${previewIndex}`, previewIndex, assetId: item.assetId, role: item.role, kind: 'individual-full', width: item.width, height: item.height, sourceRect: { x: 0, y: 0, width: source.width, height: source.height }, scale: 'downsampled', previewSha256: 'd'.repeat(64) })),
    };
    const critic = { ...base, role: 'critic' as const, previews, qualityEvidence: context };
    expect(modelMetadata(prepareGeneralImageModelContract(critic)).qualityEvidence.views.map((view: { assetId: string }) => view.assetId)).toEqual(['source', 'final']);
    for (const previewIndex of [0, 1]) {
      const request = { ...critic, previews: previews.map((item, index) => index === previewIndex ? { ...item, assetId: GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID } : item), qualityEvidence: { ...context, views: context.views.map(view => view.previewIndex === previewIndex ? { ...view, assetId: GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID } : view) } };
      expect(() => prepareGeneralImageModelContract(request)).toThrow();
    }
  });

  it('keeps prior verdict and proposal arrays private from independent critic metadata, previews and schema', () => {
    const critic = { ...ready, role: 'critic' as const, localRepairInput: { ...hint, parentAssetId: GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID }, previews: [...ready.previews, parentPreview], feedback: 'private feedback', previousProgram: 'private program' };
    const contract = prepareGeneralImageModelContract(critic), baseline = prepareGeneralImageModelContract({ ...base, role: 'critic' });
    expect(modelMetadataText(contract)).toBe(modelMetadataText(baseline));
    expect(modelText(contract)).toBe(modelText(baseline));
    expect(contract.schema).toEqual(baseline.schema);
    expect(contract.previews).toEqual(baseline.previews);
    expect(JSON.stringify(contract)).not.toContain('private');
    unavailable(critic);
  });

  it('adds localized crop-focused REPAIR guidance when repairInput has localized findings and suppresses it on global defects', async () => {
    const { GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS, GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA } = await import('@/lib/automation/generalImage/originalReferenceTypes');
    const repairService = { provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10, executionRevision: 'fixed' };
    const repairBase: GeneralImageModelRequest = {
      ...base,
      imageServicesAllowed: true,
      imageService: repairService,
      maxImageCostMicros: 100,
      previews: [preview, repairPreview],
      repairInput: { version: 'general-image-repair-input-v1', sourceAssetId: 'REPAIR', verdict: 'revise', summary: 'Locker lighting good; floor shadow missing.', issues: ['Add floor contact shadow'] },
      originalReference: { version: GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, ready: true, executionRevision: 'fixed', recipientDigest: 'a'.repeat(64), ...GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS },
      originalReferenceEligible: true,
      feedback: 'DISPLAYED candidate=candidate-1 detail=available\nreq=req-1 box=[0.05,0.75,0.80,0.20] contact origin=inherited defect major/high downsampled',
    };
    const localizedText = modelText(prepareGeneralImageModelContract(repairBase));
    expect(localizedText).toContain('prefer a crop-focused image-edit on sourceAssetId REPAIR');
    expect(localizedText).toContain('reference: { source: "ORIGINAL" }');

    const globalHazeText = modelText(prepareGeneralImageModelContract({
      ...repairBase,
      feedback: 'Glass streak repetition status=uniform-haze across all panes.',
    }));
    expect(globalHazeText).not.toContain('prefer a crop-focused image-edit on sourceAssetId REPAIR');

    const wideDefectText = modelText(prepareGeneralImageModelContract({
      ...repairBase,
      feedback: 'req=req-1 box=[0.0,0.0,0.9,0.8] lighting origin=introduced defect major/high downsampled',
    }));
    expect(wideDefectText).not.toContain('prefer a crop-focused image-edit on sourceAssetId REPAIR');
  });

  it('adds <= 80 lines guidance and rejects oversized (> 8000 char) Python scripts on post-candidate repair turns', () => {
    const postCandidateRepair: GeneralImageModelRequest = {
      ...ready,
      routing: { route: 'repair', reason: 'candidate-revision' },
    };
    const contract = prepareGeneralImageModelContract(postCandidateRepair);
    expect(contract.turnGuidance).toContain('<= 80 lines');
    const shortProgram = { proposal: { ...integrate.proposal, program: 'def edit(images, context):\n    return images["REPAIR"].copy()' } };
    expect(validateGeneralImageModelProposal(shortProgram, postCandidateRepair)).toMatchObject({ kind: 'experiment', input: 'repair-integration' });
    const hugeProgram = { proposal: { ...integrate.proposal, program: `def edit(images, context):\n    # ${'a'.repeat(8100)}\n    return images["REPAIR"].copy()` } };
    let thrown: unknown;
    try { validateGeneralImageModelProposal(hugeProgram, postCandidateRepair); } catch (error) { thrown = error; }
    expect(thrown).toMatchObject({ reason: 'invalid-proposal', detail: expect.stringContaining('8000') });
  });
});
