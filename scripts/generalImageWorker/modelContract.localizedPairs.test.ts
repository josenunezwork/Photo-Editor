import { createHash } from 'node:crypto';
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { createGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceClient';
import { verifyWorkerQualitySourcePreviews } from './workingInputReview';
import { isRecord } from '@/lib/guards';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityEvidence, type GeneralImageQualityReviewContext, type GeneralImageQualityView } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { validateGeneralImageQualityEvidence, verifyGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImagePreview } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract } from './modelContract';

const full = { x: 0, y: 0, width: 100, height: 100 };
const detail = { x: 10, y: 10, width: 30, height: 30 };
const descriptors = [
  { viewId: 'source-full', role: 'source', kind: 'individual-full', sourceRect: full },
  { viewId: 'candidate-full', role: 'candidate', kind: 'individual-full', sourceRect: full },
  { viewId: 'source-detail', role: 'source', kind: 'native-detail', sourceRect: detail },
  { viewId: 'candidate-detail', role: 'candidate', kind: 'native-detail', sourceRect: detail },
  { viewId: 'candidate-only', role: 'candidate', kind: 'native-detail', sourceRect: { x: 50, y: 50, width: 10, height: 10 } },
  { viewId: 'source-only', role: 'source', kind: 'native-detail', sourceRect: { x: 70, y: 70, width: 10, height: 10 } },
] as const;
const views: readonly GeneralImageQualityView[] = descriptors.map((view, previewIndex) => ({ ...view, previewIndex, assetId: view.role, width: view.sourceRect.width, height: view.sourceRect.height, scale: 'native', previewSha256: 'd'.repeat(64) }));
const previews: readonly GeneralImagePreview[] = views.map(view => ({ assetId: view.assetId, role: view.role, width: view.width, height: view.height, dataUrl: 'data:image/png;base64,cHJldmlldw==', ...(view.kind === 'native-detail' ? { crop: { ...view.sourceRect!, sourceWidth: 100, sourceHeight: 100 } } : {}) }));
const context: GeneralImageQualityReviewContext = { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, taskId: 'paired-task', intentEpoch: 0, reviewUnitId: 'candidate', sourceSha256: 'a'.repeat(64), candidateSha256: 'b'.repeat(64), sourceWidth: 100, sourceHeight: 100, detailAvailability: 'available', viewSetDigest: 'c'.repeat(64), views };
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: context.taskId, intentEpoch: 0, role: 'critic', routingPolicyId: 'policy', routing: { route: 'critic', reason: 'critic' }, maxModelCostMicros: 100,
  planAllowed: false, goal: 'Preserve the object and correct its contact edge.', assets: [{ id: 'source', name: 'Source', role: 'source', width: 100, height: 100 }], journal: [], previews,
  feedback: '', previousProgram: null, shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], remainingExperiments: 4, imageServicesAllowed: false, maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Correct the contact edge.' }], step: 1, qualityEvidence: context,
};

function field(value: unknown, key: string): unknown {
  if (!isRecord(value) || !Object.hasOwn(value, key)) throw new Error(`Missing schema field ${key}.`);
  return value[key];
}
function localizedFindings(schema: Record<string, unknown>): unknown {
  const variants = field(field(field(schema, 'properties'), 'proposal'), 'anyOf');
  if (!Array.isArray(variants)) throw new Error('Missing proposal variants.');
  const critique = variants.find(value => {
    const kinds = field(field(field(value, 'properties'), 'kind'), 'enum');
    return Array.isArray(kinds) && kinds[0] === 'critique';
  });
  let value = critique;
  for (const key of ['properties', 'sourceComparison', 'properties', 'localizedEvidence', 'properties', 'findings']) value = field(value, key);
  return value;
}
function findingViewIds(schema: Record<string, unknown>): readonly string[] {
  const variants = field(field(localizedFindings(schema), 'items'), 'anyOf');
  if (!Array.isArray(variants)) throw new Error('Missing finding variants.');
  const ids = variants.flatMap(variant => {
    let value = variant;
    for (const key of ['properties', 'viewIds', 'items', 'enum']) value = field(value, key);
    if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) throw new Error('Missing finding view ID enum.');
    return value as string[];
  });
  return [...new Set(ids)];
}
function evidence(viewIds: readonly string[], bbox = { x: 0.2, y: 0.2, width: 0.1, height: 0.1 }): GeneralImageQualityEvidence {
  return { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: context.viewSetDigest, findings: [{ requirementId: 'req-1', viewIds, bbox, category: 'contact', sourceObservation: 'The source boundary is visible.', candidateObservation: 'The candidate boundary is visible.', origin: 'uncertain', disposition: 'uncertain', severity: 'minor', confidence: 'low', suggestedIntervention: 'request-evidence' }] };
}

describe('localized finding schema pairs', () => {
  it('offers only views with an actual opposite-role same-rectangle peer without removing other offered evidence', () => {
    const contract = prepareGeneralImageModelContract(request);
    expect(findingViewIds(contract.schema)).toEqual(['source-full', 'candidate-full', 'source-detail', 'candidate-detail']);
    expect(contract.previews).toHaveLength(previews.length);
    expect(contract.previews.map(item => item.dataUrl)).toEqual(previews.map(item => item.dataUrl));
    expect(JSON.parse(contract.metadata).qualityEvidence.views.map((view: { viewId: string }) => view.viewId)).toEqual(views.map(view => view.viewId));
    expect(validateGeneralImageQualityEvidence(evidence(['source-detail', 'candidate-detail']), context, request.requirements)).toBe(true);
    expect(validateGeneralImageQualityEvidence(evidence(['source-full', 'candidate-full', 'source-detail', 'candidate-detail']), context, request.requirements)).toBe(true);
  });

  it('keeps the shared validator decisive when eligible IDs are chosen without their matching peers', () => {
    const eligible = findingViewIds(prepareGeneralImageModelContract(request).schema);
    for (const selected of [['source-full', 'candidate-detail'], ['source-full', 'candidate-full', 'candidate-detail']]) {
      expect(selected.every(id => eligible.includes(id))).toBe(true);
      expect(validateGeneralImageQualityEvidence(evidence(selected), context, request.requirements)).toBe(false);
    }
    expect(validateGeneralImageQualityEvidence(evidence(['source-full', 'candidate-only']), context, request.requirements)).toBe(false);
  });

  it('advertises nonissues only with no severity and no intervention', () => {
    const schema = localizedFindings(prepareGeneralImageModelContract(request).schema);
    if (!isRecord(schema)) throw new Error('Missing localized findings schema.');
    const nonissue = { ...evidence(['source-full', 'candidate-full']).findings[0], origin: 'inherited', disposition: 'nonissue', severity: 'none', suggestedIntervention: 'none' };
    const validator = new Ajv();
    expect(validator.validate(schema, [nonissue])).toBe(true);
    expect(validator.validate(schema, [{ ...nonissue, severity: 'minor' }])).toBe(false);
    expect(validator.validate(schema, [{ ...nonissue, suggestedIntervention: 'local-compositing' }])).toBe(false);
  });

  it('admits verified mixed sheet/full evidence with a valid empty-findings schema when no peer exists', async () => {
    const rgba = Uint8Array.from([1, 2, 3, 255]), result = Uint8Array.from([4, 5, 6, 255]);
    const source = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(1, 1, rgba)! };
    const candidate = encodeGeneralImagePixels(1, 1, result)!;
    const previews = [await createGeneralImagePreview(source, 'source', 'source'), await createGeneralImagePreview(candidate, 'candidate', 'candidate')];
    const identity = { taskId: request.taskId, intentEpoch: 0, reviewUnitId: 'candidate', sourceSha256: createHash('sha256').update(rgba).digest('hex'), candidateSha256: createHash('sha256').update(result).digest('hex'), sourceWidth: 1, sourceHeight: 1 };
    const qualityEvidence = await createGeneralImageQualityReviewContext(identity, previews, [{ viewId: 'source-sheet', previewIndex: 0, kind: 'sheet-triage' }, { viewId: 'candidate-full', previewIndex: 1, kind: 'individual-full' }]);
    expect(qualityEvidence).not.toBeNull();
    const { rgbaBase64: _pixels, ...sourceInfo } = source;
    const admitted = parseGeneralImageModelRequest({ ...request, routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, assets: [sourceInfo], previews, qualityEvidence });
    expect(admitted).not.toBeNull();
    expect(await verifyGeneralImageQualityReviewContext(qualityEvidence, previews, identity)).not.toBeNull();
    expect(await verifyWorkerQualitySourcePreviews(admitted!, source, () => true)).toBe(true);
    const contract = prepareGeneralImageModelContract(admitted!), findingSchema = localizedFindings(contract.schema);
    expect(new Ajv().validateSchema(contract.schema)).toBe(true);
    expect(field(findingSchema, 'maxItems')).toBe(0);
    expect(field(findingSchema, 'items')).toEqual({ type: 'null' });
    expect(contract.previews).toHaveLength(2);
    expect(JSON.parse(contract.metadata).qualityEvidence.views).toHaveLength(2);
    const empty = { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: qualityEvidence!.viewSetDigest, findings: [] };
    expect(validateGeneralImageQualityEvidence(empty, qualityEvidence!, admitted!.requirements)).toBe(true);
    const proposal = { kind: 'critique', verdict: 'uncertain', uncertainReason: 'insufficient-evidence', summary: 'Unpaired evidence does not support a localized comparison.', issues: [], metRequirementIds: [], unmetRequirementIds: [], sourceComparison: { revision: 'source-comparison-v2', reviewScope: 'unclear', edgeEvidence: 'insufficient', requirements: [{ requirementId: 'req-1', sourceObservation: 'The source sheet is shown.', candidateObservation: 'The result full view is shown.', result: 'unclear' }], preservation: { sourceLandmarks: ['Source sheet content'], candidateDifferences: ['Comparison remains uncertain'], result: 'unclear' }, localizedEvidence: empty } };
    const validator = new Ajv();
    expect(validator.validate(contract.schema, { proposal })).toBe(true);
    const nonempty = { ...evidence(['source-sheet', 'candidate-full']), viewSetDigest: qualityEvidence!.viewSetDigest };
    expect(validator.validate(contract.schema, { proposal: { ...proposal, sourceComparison: { ...proposal.sourceComparison, localizedEvidence: nonempty } } })).toBe(false);
    expect(validateGeneralImageQualityEvidence(nonempty, qualityEvidence!, admitted!.requirements)).toBe(false);
  });

  it('still requires every cited member to cover the whole finding even when every pair is complete', () => {
    const selected = ['source-full', 'candidate-full', 'source-detail', 'candidate-detail'];
    expect(validateGeneralImageQualityEvidence(evidence(selected, { x: 0.05, y: 0.05, width: 0.5, height: 0.5 }), context, request.requirements)).toBe(false);
  });
});
