import Ajv from 'ajv';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { describe, expect, it } from 'vitest';
import { isRecord } from '@/lib/guards';
import { GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA } from '@/lib/automation/generalImage/currentRegionInputTypes';
import type { GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { createGeneralImageSupportSetFixture } from '@/test/generalImageSupportSetFixture';
import { generalImageMethodMetadata } from '@/lib/automation/generalImage/methodProtocol';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';
import { modelMetadata, modelText } from './modelContractTestView';

const currentRegion: GeneralImageRegionReference = { id: 'current-object', taskId: 'task-current', intentEpoch: 0, sourceAssetId: 'CURRENT', sourceSha256: 'c'.repeat(64), maskSha256: 'b'.repeat(64), width: 20, height: 10, version: 1, bounds: { x: 0, y: 0, width: 10, height: 10 }, coverage: 0.5, parentIds: [], overlayPreviewId: null, provenance: 'model', modelId: 'sam3', checkpointSha256: 'd'.repeat(64), score: 0.9, scoreKind: 'predicted-iou' };
const otherCurrent = { ...currentRegion, id: 'other-current' };
const originalRegion = { ...currentRegion, id: 'original-object', sourceAssetId: 'source', sourceSha256: 'a'.repeat(64) };
const preview = { assetId: 'CURRENT', role: 'candidate' as const, width: 20, height: 10, dataUrl: 'data:image/png;base64,Y3VycmVudA==' };
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: currentRegion.taskId, intentEpoch: 0, role: 'planner', routingPolicyId: 'policy', routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 100,
  planAllowed: false, goal: 'Recolor the new object and retain the accepted setting.', assets: [{ id: 'source', name: 'Source', role: 'source', width: 20, height: 10 }], journal: [], previews: [preview],
  feedback: '', previousProgram: null, shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], remainingExperiments: 4, imageServicesAllowed: false, maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Recolor the new object.', status: 'open' }], step: 1, remainingRegionOperations: 4,
  currentRegionInput: { version: GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA, ready: true }, regions: [originalRegion, currentRegion, otherCurrent],
  regionCapabilities: [{ modelId: 'sam3', checkpointSha256: 'd'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }, { promptKind: 'text', scoreKind: 'detector-confidence' }] }],
};
const geometric = { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null };
const segment = { proposal: { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'CURRENT', modelId: 'sam3', prompt: { kind: 'text', text: 'planter', exemplarBox: null } }, explanation: 'Locate the object in the accepted setting.', zeroMatchFallback: null, requirementIds: ['req-1'] } };
const experiment = { proposal: { kind: 'experiment', input: 'CURRENT', targetRegionId: currentRegion.id, program: 'def edit(images, context): return images[context["sourceAssetId"]].copy()', explanation: 'Recolor within its current-bound mask.', requirementIds: ['req-1'] } };

function records(value: unknown): readonly Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(records);
  return isRecord(value) ? [value, ...Object.values(value).flatMap(records)] : [];
}
function segmentSources(request: GeneralImageModelRequest): readonly string[] {
  return [...new Set(records(prepareGeneralImageModelContract(request).schema).flatMap(record => {
    const properties = record.properties;
    return isRecord(properties) && isRecord(properties.kind) && Array.isArray(properties.kind.enum) && properties.kind.enum[0] === 'segment' && isRecord(properties.sourceAssetId) && Array.isArray(properties.sourceAssetId.enum) ? properties.sourceAssetId.enum.filter((id): id is string => typeof id === 'string') : [];
  }))];
}
function currentExperiments(request: GeneralImageModelRequest): readonly Record<string, unknown>[] {
  return records(prepareGeneralImageModelContract(request).schema).filter(record => isRecord(record.properties) && isRecord(record.properties.input) && Array.isArray(record.properties.input.enum) && record.properties.input.enum[0] === 'CURRENT');
}
function unavailable(changes: Partial<GeneralImageModelRequest>): void {
  const changed = { ...request, ...changes }, contract = prepareGeneralImageModelContract(changed);
  expect(modelMetadata(contract)).not.toHaveProperty('currentRegionInput');
  expect(segmentSources(changed)).not.toContain('CURRENT'); expect(currentExperiments(changed)).toEqual([]);
  expect(() => validateGeneralImageModelProposal(segment, changed)).toThrow();
  expect(() => validateGeneralImageModelProposal(experiment, changed)).toThrow();
}

describe('accepted CURRENT region model contract', () => {
  it('offers the existing segment source and regional Python selector only for the complete admitted path', () => {
    const contract = prepareGeneralImageModelContract(request), metadata = modelMetadata(contract);
    expect(segmentSources(request)).toEqual(['source', 'CURRENT']);
    expect(metadata.currentRegionInput).toMatchObject({ version: GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA, ready: true, sourceAssetId: 'CURRENT', originalProtectionPreserved: true });
    expect(metadata.experimentContract.context.sourceAssetId).toBe('source');
    expect(modelText(contract)).toContain('images[context["sourceAssetId"]] is CURRENT');
    expect(modelText(contract)).toContain('the worker retains ORIGINAL independently');
    expect(validateGeneralImageModelProposal(segment, request)).toMatchObject({ kind: 'region', operation: { sourceAssetId: 'CURRENT' } });
    expect(validateGeneralImageModelProposal(experiment, request)).toMatchObject({ kind: 'experiment', input: 'CURRENT', targetRegionId: currentRegion.id });
    expect(currentExperiments(request)).toMatchObject([{ additionalProperties: false, properties: { targetRegionId: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' } } }]);
    // The handle set changes per turn, so text.format names only the id grammar (cache-stable); metadata lists the handles and admission refuses others.
    expect(modelMetadata(contract).regions).toEqual(expect.arrayContaining([expect.objectContaining({ id: currentRegion.id }), expect.objectContaining({ id: otherCurrent.id })]));
    expect(() => validateGeneralImageModelProposal({ proposal: { ...experiment.proposal, targetRegionId: 'unlisted-region' } }, request)).toThrow();
    expect(JSON.stringify(currentExperiments(request))).not.toMatch(/outputId|acceptedReviewId|selectionRevision|scopeDigest|pixels/);
  });

  it('preserves a valid legacy schema for an actually admitted empty-source planner request', () => {
    const { currentRegionInput: _current, remainingRegionOperations: _operations, ...legacy } = request;
    const admitted = parseGeneralImageModelRequest({ ...legacy, routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, planAllowed: true, assets: [], previews: [], regions: [], regionCapabilities: [] });
    expect(admitted).not.toBeNull();
    const contract = prepareGeneralImageModelContract(admitted!);
    expect(new Ajv().validateSchema(contract.schema)).toBe(true);
    const segmentSchemas = records(contract.schema).filter(record => isRecord(record.properties) && isRecord(record.properties.kind) && Array.isArray(record.properties.kind.enum) && record.properties.kind.enum[0] === 'segment');
    expect(segmentSchemas.length).toBeGreaterThan(0);
    for (const schema of segmentSchemas) {
      if (!isRecord(schema.properties)) throw new Error('Missing segment properties.');
      expect(schema.properties.sourceAssetId).toEqual({ type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' });
    }
    expect(modelMetadata(contract)).not.toHaveProperty('currentRegionInput');
    expect(() => validateGeneralImageModelProposal(segment, admitted!)).toThrow();
  });

  it('requires explicit capability, sharing, matching current preview and ordinary active scope', async () => {
    for (const changes of [{ currentRegionInput: undefined }, { currentRegionInput: { version: GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA, ready: false } }, { shareEvidence: false }, { previews: [] }, { previews: [preview, preview] }, { previews: [{ ...preview, role: 'source' as const }] }, { previews: [{ ...preview, width: 19 }] }, { previews: [{ ...preview, dataUrl: 'https://unreviewed.invalid/image.png' }] }, { planRequired: true }]) unavailable(changes);
    const { version } = await createGeneralImageSupportSetFixture();
    unavailable({ loadedMethod: version });
    unavailable({ requirements: [{ ...request.requirements[0]!, proof: { kind: 'method-tested', visualRequirementIds: ['req-1'] } }] });
    unavailable({ assets: [...request.assets, { id: 'reference', name: 'Reference', role: 'reference', width: 20, height: 10 }] });
    unavailable({ cohortBinding: { cohortId: 'cohort', itemId: 'item', candidatePixelDigest: 'a'.repeat(64) } });
    unavailable({ collectionBinding: { collectionId: 'collection', manifestDigest: 'a'.repeat(64), admissionId: 'admission', executionEpoch: 1, memberId: 'member', attemptId: 'attempt', candidatePixelDigest: 'b'.repeat(64) } });
    unavailable({ browserCompositionEvidence: { kind: 'source-cutout', sourceSha256: 'a'.repeat(64), candidateSha256: 'b'.repeat(64), editable: true } });
    const poisoned = { ...request, currentRegionInput: { ...request.currentRegionInput!, outputId: 'private-output' } };
    expect(modelMetadata(prepareGeneralImageModelContract(poisoned))).not.toHaveProperty('currentRegionInput');
    expect(() => validateGeneralImageModelProposal(segment, poisoned)).toThrow();
  });

  it('retains original choices, inert method context and local eligibility without image-service affordability', async () => {
    const original = { proposal: { ...segment.proposal, operation: { ...segment.proposal.operation, sourceAssetId: 'source' } } };
    expect(validateGeneralImageModelProposal(original, request)).toMatchObject({ operation: { sourceAssetId: 'source' } });
    const ordinary = { proposal: { kind: 'experiment', program: experiment.proposal.program, explanation: 'Edit original support.', targetRegionId: originalRegion.id, requirementIds: ['req-1'] } };
    expect(validateGeneralImageModelProposal(ordinary, request)).not.toHaveProperty('input');
    const { version } = await createGeneralImageSupportSetFixture();
    const method = generalImageMethodMetadata(version), learning = { methodId: method.methodId, contentDigest: method.contentDigest, outcome: 'failed-here' as const, reason: 'critic-rejected' as const, conditions: { artifactKind: 'python' as const, referenceCount: 0, targetMode: 'whole-image' as const, protectedArea: true }, reviewBasis: 'expert' as const };
    const inert = { ...request, methods: [method], methodLearning: [learning] };
    expect(modelMetadata(prepareGeneralImageModelContract(inert)).methodLearning).toEqual([learning]);
    expect(validateGeneralImageModelProposal(experiment, inert)).toMatchObject({ input: 'CURRENT' });
    for (const changes of [{ imageServicesAllowed: false, imageService: undefined, maxImageCostMicros: 0 }, { imageServicesAllowed: true, imageService: { provider: 'service', model: 'image', executionRevision: 'fixed', maxCostMicrosPerCall: 1000 }, maxImageCostMicros: 1 }]) expect(validateGeneralImageModelProposal(experiment, { ...request, ...changes })).toMatchObject({ input: 'CURRENT' });
  });

  it('requires a listed CURRENT target and preserves handle use after new region capacity ends', () => {
    for (const targetRegionId of [undefined, null, originalRegion.id, 'unknown']) expect(() => validateGeneralImageModelProposal({ proposal: { ...experiment.proposal, targetRegionId } }, request)).toThrow();
    for (const changed of [{ ...currentRegion, taskId: 'stale-task' }, { ...currentRegion, intentEpoch: 1 }, { ...currentRegion, width: 19 }, { ...currentRegion, coverage: 0 }, { ...currentRegion, sourceAssetId: 'source' }]) expect(() => validateGeneralImageModelProposal(experiment, { ...request, regions: [changed] })).toThrow();
    const exhausted = { ...request, remainingRegionOperations: 0 };
    expect(validateGeneralImageModelProposal(experiment, exhausted)).toMatchObject({ input: 'CURRENT' });
    expect(currentExperiments(exhausted)).toHaveLength(1);
    expect(() => validateGeneralImageModelProposal(segment, exhausted)).toThrow();
    expect(currentExperiments({ ...request, regions: [originalRegion] })).toEqual([]);
    expect(segmentSources({ ...request, regionCapabilities: [] })).not.toContain('CURRENT');
  });

  it('keeps refine and algebra bound to the same current source and accepted-raster digest', () => {
    const refine = { proposal: { ...segment.proposal, operation: { kind: 'refine', regionId: currentRegion.id, prompt: geometric } } };
    const derive = { proposal: { ...segment.proposal, operation: { kind: 'derive', operation: 'union', regionIds: [currentRegion.id, otherCurrent.id], radiusPx: 1 } } };
    expect(validateGeneralImageModelProposal(refine, request)).toMatchObject({ operation: { kind: 'refine' } });
    expect(validateGeneralImageModelProposal(derive, request)).toMatchObject({ operation: { kind: 'derive' } });
    expect(() => validateGeneralImageModelProposal(refine, { ...request, currentRegionInput: undefined })).toThrow();
    expect(() => validateGeneralImageModelProposal({ proposal: { ...derive.proposal, operation: { ...derive.proposal.operation, regionIds: [currentRegion.id, originalRegion.id] } } }, request)).toThrow();
    expect(() => validateGeneralImageModelProposal(derive, { ...request, regions: [currentRegion, { ...otherCurrent, sourceSha256: 'e'.repeat(64) }] })).toThrow();
  });

  it('rejects REPAIR segmentation, unavailable native models and modes, and all unchanged consumers of CURRENT handles', () => {
    for (const operation of [{ ...segment.proposal.operation, sourceAssetId: 'REPAIR' }, { ...segment.proposal.operation, modelId: 'invented' }]) expect(() => validateGeneralImageModelProposal({ proposal: { ...segment.proposal, operation } }, request)).toThrow();
    expect(() => validateGeneralImageModelProposal(segment, { ...request, regionCapabilities: [{ ...request.regionCapabilities![0]!, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] })).toThrow();
    const proposals = [
      { ...experiment.proposal, input: undefined },
      { kind: 'image-edit', prompt: 'Recolor the object.', sourceAssetId: 'source', maskAssetId: null, targetRegionId: currentRegion.id, explanation: 'Edit.', requirementIds: ['req-1'] },
      { kind: 'compose', plan: { kind: 'source-cutout', regionId: currentRegion.id, name: 'Cutout' }, explanation: 'Edit.', requirementIds: ['req-1'] },
      { kind: 'method-use', methodId: 'method', contentDigest: 'a'.repeat(64), invocation: { parameters: [], referenceBindings: [], targetRegionId: currentRegion.id }, requirementIds: ['req-1'] },
    ];
    for (const proposal of proposals) expect(() => validateGeneralImageModelProposal({ proposal }, request)).toThrow();
    for (const field of [{ outputId: 'invented' }, { pixels: 'invented' }, { acceptedReviewId: 'invented' }]) expect(() => validateGeneralImageModelProposal({ proposal: { ...experiment.proposal, ...field } }, request)).toThrow();
  });

  it('keeps the current capability, extra preview and operation guidance out of independent critic projection', () => {
    const critic = prepareGeneralImageModelContract({ ...request, role: 'critic' });
    expect(modelMetadata(critic)).not.toHaveProperty('currentRegionInput');
    expect(critic.previews).toEqual([]);
    expect(modelText(critic)).not.toContain('currentRegionInput permits');
    expect(segmentSources({ ...request, role: 'critic' })).toEqual([]);
    expect(() => validateGeneralImageModelProposal(experiment, { ...request, role: 'critic' })).toThrow();
  });
});
