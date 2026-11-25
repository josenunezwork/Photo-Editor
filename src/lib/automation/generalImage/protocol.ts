import { GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE } from './criticCoverageKernel';
import {
  GENERAL_IMAGE_VERIFICATION_OVERVIEW_CHARACTERS, generalImageVerificationPreviewsAllowed, generalImageVerificationRubric,
  parseGeneralImageVerificationChecks, parseGeneralImageVerificationContext,
} from './boundedVerification';
import { GENERAL_IMAGE_CONTINUATION_ACTIONS, GENERAL_IMAGE_CONTINUATION_BASES, isGeneralImageContinuationAction, isGeneralImageContinuationBase, type GeneralImageContinuationAdmission } from './continuationAdmission';
import { GENERAL_IMAGE_OPERATION_PREVIEW_CHARACTERS, GENERAL_IMAGE_OPERATION_PREVIEW_EDGE, parseGeneralImageOperationPlanReply, parseGeneralImageOperationScene } from './operationRegistry';
import { parseGeneralImageLayerProgramContext, parseGeneralImageLayerProgramReply } from './layerProgramContract';
import { parseGeneralImageFrameTransform, sameFrameSize } from './framing';
import type { GeneralImagePreservationCheckResult } from './preservationRubric';
import { parseGeneralImageProviderRefusal } from './imageProviderRefusal';
import { parseGeneralImageImageReceipt } from './imageReceipt';
import {
  parseGeneralImageApprovedReference,
  parseGeneralImageApprovedReferenceDigests,
  parseGeneralImageApprovedReferences,
} from './approvedReferences';
import { parseGeneralImageLocalCriticCapability, parseGeneralImageLocalCriticReport } from './localCriticProtocol';
import { parseGeneralImageAreaOrigin, parseGeneralImageEditScope } from './editScope';
import { parseGeneralImagePixelLockSummary } from './pixelLock';
import { generalImagePngDataUrl } from './base64Shape';
import { parseGeneralImageImageVariantsProposal, parseGeneralImageImageVariantsCapability, parseGeneralImageImageVariantsCapacity } from './imageVariantProtocol';
import {
  parseGeneralImageBatchCritiqueProposal,
  parseGeneralImageBatchReviewContext,
  parseGeneralImageMultiPlanPlanningContext,
  decodeBatchSubjectExclusions,
  parseGeneralImageMultiPlanProposal,
} from './multiPlanPolicy';
import { GENERAL_IMAGE_MULTI_PLAN_LABELS, GENERAL_IMAGE_MULTI_PLAN_LIMITS, type GeneralImageBatchWorkingReviewBinding, type GeneralImageMultiPlanLabel } from './multiPlanTypes';
import { parseGeneralImageOriginalReferenceSelection, parseGeneralImageOriginalReferenceCapability, parseGeneralImageOriginalReferenceAdmission } from './originalReferenceProtocol';
import { parseGeneralImageDiagnosticCandidateCapability, parseGeneralImageDiagnosticCandidateProposal, parseGeneralImageDiagnosticCandidateSelection, parseGeneralImageDiagnosticCandidateTarget, parseGeneralImageDiagnosticCandidateDescriptor } from './diagnosticCandidateProtocol';
import { GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_MAP_PREFIX, GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_OUTPUT_PREFIX } from './diagnosticCandidateTypes';
import { parseGeneralImageCriteriaRevisionContext, parseGeneralImageCriteriaRevisionProposal } from './criteriaRevisionProtocol';
import { parseGeneralImageDiagnosticRasterCapability, parseGeneralImageDiagnosticRasterProposal, parseGeneralImageDiagnosticRasterDescriptor } from './diagnosticRasterProtocol';
import { GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS } from './diagnosticRasterTypes';
import { parseGeneralImageCurrentRegionInput, parseGeneralImageCurrentRegionInputCapability } from './currentRegionInputProtocol';
import { GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID } from './localRepairInputTypes';
import { parseGeneralImageLocalRepairInput, parseGeneralImageLocalRepairInputCapability, parseGeneralImageLocalRepairInputPlanningContext } from './localRepairInputProtocol';
import { GENERAL_IMAGE_CONTINUATION_PARENT_ID } from './continuationReviewTypes';
import { parseGeneralImageContinuationReviewBinding, parseGeneralImageContinuationReviewCapability } from './continuationReviewProtocol';
import { parseGeneralImageQualityEvidenceCapability, parseGeneralImageQualityReviewContext, parseGeneralImageQualityEvidence } from './qualityEvidenceProtocol';
import { GENERAL_IMAGE_QUALITY_CATEGORIES, GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS, GENERAL_IMAGE_QUALITY_ORIGINS } from './qualityEvidenceTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from './repairInputTypes';
import { parseGeneralImageRepairInputCapability, parseGeneralImageRepairInputPlanningContext, parseGeneralImageRepairReviewReceipt, parseGeneralImageRepairServiceInput } from './repairInputProtocol';
import { parseGeneralImageNativeAdjustmentStepProposal, parseGeneralImageNativeAdjustmentStepCapability, parseGeneralImageNativeAdjustmentStepPlanningContext } from './nativeAdjustmentStepProtocol';
import { parseGeneralImageGenerativeReviewCapability } from './featureCapabilities';
import { parseGeneralImageMethodSupportSetCapability } from './methodSupportSetPreparationProtocol';
import { parseGeneralImageWorkingInputCapability, parseGeneralImageWorkingOutputProof, parseGeneralImageWorkingReviewBinding, parseGeneralImageWorkingAcceptedReview, parseGeneralImageWorkingServiceInput } from './workingInputProtocol';
import { parseGeneralImageCollectionExecutionCapability } from './collection/collectionExecuteProtocol';
import { parseGeneralImageCollectionReferenceCapability } from './collection/collectionReferenceProtocol';
import { parseGeneralImageCollectionSelectionCapability } from './collection/collectionSelectionProtocol';
import { parseGeneralImageCollectionRepairCapability } from './collection/collectionRepairProtocol';
import { parseGeneralImageCollectionCapability, parseGeneralImageCollectionExecutionBinding } from './collection/collectionReceiptProtocol';
import { parseGeneralImageMethodRegionPreparationCapability, parseGeneralImageMethodPreparedReferenceCapability } from './methodRegionPreparationProtocol';
import { parseGeneralImageMethodLearningProjection } from './methodLearning';
import { parseGeneralImageMethodDefinition, parseGeneralImageMethodInvocation, parseGeneralImageMethodMetadata, parseGeneralImageMethodVersion, parseGeneralImageMethodExecution, validateGeneralImageMethodInvocation, renderGeneralImageMethodPrompt } from './methodProtocol';
import { parseGeneralImageModelCallCapacityCapability, parseGeneralImageModelCallCapacity, parseGeneralImageModelReceipt, parseGeneralImageModelRoutingPolicy, parseGeneralImageRouting } from './modelRouting';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { isExactDataRecord } from '@/lib/automation/guards';
import { decodeGeneralImagePixels, generalImageByteLength, isValidGeneralImagePixels } from './pixels';
import { parseGeneralImageCompositionPlan } from './compositionProtocol';
import { GENERAL_IMAGE_METHOD_LIMITS } from './methodTypes';
import { GENERAL_IMAGE_REGION_LIMITS } from './regionTypes';
import { GENERAL_IMAGE_REGION_CHAIN_MAX_STEPS, type GeneralImageRegionChainProposal, type GeneralImageRegionChainRequest, type GeneralImageRegionChainResult } from './types';
import { parseGeneralImageRegionOperation, parseGeneralImageRegionPrompt, parseGeneralImageRegionReference, parseGeneralImageRegionResource } from './regionProtocol';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { generalImageModelCallCap, isGeneralImageModelCallCap, GENERAL_IMAGE_LIMITS as LIMIT, GENERAL_IMAGE_PROTOCOL as VERSION, GENERAL_IMAGE_PREVIEW_EDGE, GENERAL_IMAGE_CRITIC_OVERVIEW_EDGE, GENERAL_IMAGE_PREVIEW_DATA_URL_LIMIT, GENERAL_IMAGE_CRITIC_OVERVIEW_DATA_URL_LIMIT, type GeneralImageBrowserGeometryMeasurement, type GeneralImageInspectionRect, type GeneralImageLocalRepairScope, type GeneralImageOpenFindingBox, type GeneralImagePriorOpenFinding, type GeneralImageAsset, type GeneralImageAssetInfo, type GeneralImageExperimentDiagnostic, type GeneralImageExperimentOutcome, type GeneralImageExperimentRequest, type GeneralImageExperimentResult, type GeneralImageJournalEntry, type GeneralImageMeasurement, type GeneralImageRegionMeasurement, type GeneralImageModelRequest, type GeneralImageObservation, type GeneralImagePartialPreview, type GeneralImagePixels, type GeneralImagePreview, type GeneralImagePreviewCrop, type GeneralImageProgramReport, type GeneralImageProposal, type GeneralImageRequirementInfo, type GeneralImageRequirementProof, type GeneralImageMethodRequirement, type GeneralImageRequirementStatus, type GeneralImageServiceRequest, type GeneralImageServiceResult, type GeneralImageVerifiedFacts, type GeneralImageWorkerStatus } from './types';

export const GENERAL_IMAGE_MAX_WIRE_BYTES = 48 * 1024 * 1024;
export const GENERAL_IMAGE_MAX_PARTIAL_PREVIEWS = 3;
const text = (v: unknown, max = 4000, empty = false): v is string => typeof v === 'string' && v.length <= max && (empty || v.trim().length > 0);
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(v);
/**
 * One to five distinct region handles whose masks an experiment also receives: one region to edit plus up to four to
 * keep, which is what `recolor_to_target` takes as protect masks. The asset and pixel budgets still bound it per task.
 */
export const GENERAL_IMAGE_MAX_MASK_REGIONS = 5;
const maskRegionIds = (v: unknown): v is readonly string[] => Array.isArray(v) && v.length >= 1 && v.length <= GENERAL_IMAGE_MAX_MASK_REGIONS && v.every(id) && new Set(v).size === v.length;
const count = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
const strings = (v: unknown, max = 12, maxCharacters = 2000): readonly string[] | null => {
  const values = readDenseDataArray(v, max);
  return values && values.every((item): item is string => text(item, maxCharacters)) ? values : null;
};
const requirementIds = (value: unknown): readonly string[] | null => value === undefined || value === null ? [] : strings(value, LIMIT.maxRequirements, 80)?.every(id) ? strings(value, LIMIT.maxRequirements, 80) : null;
const fraction = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

function regionChainProposal(value: unknown): GeneralImageRegionChainProposal | null {
  const v = readExactDataRecord(value, { required: ['kind', 'steps', 'edit', 'explanation'] });
  const steps = v ? readDenseDataArray(v.steps, GENERAL_IMAGE_REGION_CHAIN_MAX_STEPS) : null;
  if (!v || !steps?.length || !text(v.explanation)) return null;
  const parsed: GeneralImageRegionChainProposal['steps'][number][] = [];
  for (const [index, item] of steps.entries()) {
    const step = readExactDataRecord(item, { required: ['id', 'operation', 'minCoverage', 'maxCoverage', 'minScore', 'scoreKind'] });
    const operation = step ? parseGeneralImageRegionOperation(step.operation, /^\$[1-4]$/) : null;
    if (!step || !operation || step.id !== `$${index + 1}` || !fraction(step.minCoverage) || !fraction(step.maxCoverage) || step.minCoverage > step.maxCoverage) return null;
    const parents = operation.kind === 'refine' ? [operation.regionId] : operation.kind === 'derive' ? operation.regionIds : [];
    if (parents.some(parent => !parsed.some(prior => prior.id === parent))) return null;
    const { minScore, scoreKind } = step;
    if (!(minScore === null || fraction(minScore)) || !(scoreKind === null || scoreKind === 'predicted-iou' || scoreKind === 'detector-confidence')) return null;
    if (operation.kind === 'derive' ? minScore !== null || scoreKind !== null : minScore === null || scoreKind === null) return null;
    parsed.push({ id: step.id, operation, minCoverage: step.minCoverage, maxCoverage: step.maxCoverage, minScore, scoreKind });
  }
  if (v.edit === null) return { kind: 'chain', steps: parsed, edit: null, explanation: v.explanation };
  const edit = readExactDataRecord(v.edit, { required: ['stepId'], optional: ['prompt', 'program', 'requirementIds'] });
  if (!edit || typeof edit.stepId !== 'string' || !parsed.some(step => step.id === edit.stepId)) return null;
  const ids = requirementIds(edit.requirementIds);
  const action = edit.program === undefined && text(edit.prompt) ? { prompt: edit.prompt }
    : edit.prompt === undefined && text(edit.program, LIMIT.maxProgramCharacters) ? { program: edit.program } : null;
  return ids && action ? { kind: 'chain', steps: parsed, edit: { stepId: edit.stepId, ...action, requirementIds: ids }, explanation: v.explanation } : null;
}

export function generalImageRegionChainCapacity(request: GeneralImageModelRequest): number {
  if (request.role !== 'planner' || !request.shareEvidence || request.planRequired || request.criteriaRevision || request.collectionBinding || request.loadedMethod
    || !request.regionCapabilities?.length) return 0;
  return Math.max(0, Math.min(request.regionChainMaxSteps ?? 0, GENERAL_IMAGE_REGION_CHAIN_MAX_STEPS,
    request.remainingRegionOperations ?? 0, request.remainingExperiments));
}

export function generalImageRegionChainProposalAllowed(request: GeneralImageModelRequest, proposal: GeneralImageRegionChainProposal): boolean {
  if (proposal.steps.length > generalImageRegionChainCapacity(request)) return false;
  if (proposal.edit && (proposal.steps.length >= request.remainingExperiments
    || ('program' in proposal.edit ? !request.regionChainExperiment : !request.imageServicesAllowed))) return false;
  const source = request.assets.find(asset => asset.role === 'source');
  const claimable = request.requirements.filter(item => !item.proof || item.proof.kind === 'visual');
  return !!source && !proposal.edit?.requirementIds?.some(id => !claimable.some(item => item.id === id))
    && proposal.steps.every(({ operation }) => operation.kind !== 'segment' || operation.sourceAssetId === source.id
      && request.regionCapabilities?.some(capability => capability.modelId === operation.modelId && capability.scoreModes.some(mode => mode.promptKind === operation.prompt.kind)));
}
const requirementStatuses: readonly GeneralImageRequirementStatus[] = ['open', 'met', 'kept', 'declined'];
/** One to four source-pixel boxes inside the source; anything else refuses the request. */
function targetRects(value: unknown, width: number, height: number): readonly GeneralImageInspectionRect[] | null {
  const values = readDenseDataArray(value, 4);
  if (!values || values.length === 0) return null;
  const rects = values.map(item => {
    const v = readExactDataRecord(item, { required: ['x', 'y', 'width', 'height'] });
    return v && count(v.x) && count(v.y) && count(v.width) && count(v.height) && v.width >= 1 && v.height >= 1 && v.x + v.width <= width && v.y + v.height <= height ? Object.freeze({ x: v.x, y: v.y, width: v.width, height: v.height }) : null;
  });
  return rects.every(rect => rect !== null) ? Object.freeze(rects as GeneralImageInspectionRect[]) : null;
}
const PRIOR_FINDING_SEVERITIES = ['minor', 'major', 'critical'] as const;
/** At most twelve prior open findings, each a normalized box with its severity and category. */
function priorOpenFindings(value: unknown): readonly GeneralImagePriorOpenFinding[] | null {
  const values = readDenseDataArray(value, GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS.findings);
  if (!values) return null;
  const findings = values.map(item => {
    const v = readExactDataRecord(item, { required: ['bbox', 'severity', 'category'] });
    const box = v ? readExactDataRecord(v.bbox, { required: ['x', 'y', 'width', 'height'] }) : null;
    if (!v || !box || ![box.x, box.y, box.width, box.height].every(item => typeof item === 'number' && Number.isFinite(item))) return null;
    const { x, y, width, height } = box as unknown as GeneralImageInspectionRect;
    if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1 || y + height > 1 || typeof v.severity !== 'string' || !(PRIOR_FINDING_SEVERITIES as readonly string[]).includes(v.severity) || typeof v.category !== 'string' || !(GENERAL_IMAGE_QUALITY_CATEGORIES as readonly string[]).includes(v.category)) return null;
    return Object.freeze({ bbox: Object.freeze({ x, y, width, height }), severity: v.severity as GeneralImagePriorOpenFinding['severity'], category: v.category as GeneralImagePriorOpenFinding['category'] });
  });
  return findings.every(finding => finding !== null) ? Object.freeze(findings as GeneralImagePriorOpenFinding[]) : null;
}
function regionCapabilities(value: unknown): readonly import('./regionTypes').GeneralImageRegionCapability[] | null {
  const values = readDenseDataArray(value, 4);
  if (!values) return null;
  const parsed = values.map((raw) => {
    const capability = readExactDataRecord(raw, { required: ['modelId', 'checkpointSha256', 'scoreModes'] }); const modes = capability ? readDenseDataArray(capability.scoreModes, 2) : null;
    const scoreModes = modes?.map(mode => { const value = readExactDataRecord(mode, { required: ['promptKind', 'scoreKind'] }); return value && (value.promptKind === 'geometric' || value.promptKind === 'text') && (value.scoreKind === 'predicted-iou' || value.scoreKind === 'detector-confidence') ? { promptKind: value.promptKind as 'geometric' | 'text', scoreKind: value.scoreKind as 'predicted-iou' | 'detector-confidence' } : null; });
    return capability && typeof capability.modelId === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(capability.modelId) && typeof capability.checkpointSha256 === 'string' && /^[a-f0-9]{64}$/.test(capability.checkpointSha256) && scoreModes && scoreModes.length > 0 && scoreModes.every(mode => mode !== null) && new Set(scoreModes.map(mode => mode?.promptKind)).size === scoreModes.length ? { modelId: capability.modelId, checkpointSha256: capability.checkpointSha256, scoreModes: scoreModes as NonNullable<typeof scoreModes[number]>[] } : null;
  });
  return parsed.some(capability => capability === null) || new Set(parsed.map(capability => capability?.modelId)).size !== parsed.length ? null : parsed as NonNullable<typeof parsed[number]>[];
}
function parseRequirementProof(value: unknown): GeneralImageRequirementProof | null {
  const visual = readExactDataRecord(value, { required: ['kind'] });
  if (visual?.kind === 'visual') return { kind: 'visual' };
  const method = readExactDataRecord(value, { required: ['kind', 'visualRequirementIds'] });
  const ids = method ? strings(method.visualRequirementIds, LIMIT.maxRequirements, 80) : null;
  return method && (method.kind === 'method-tested' || method.kind === 'method-reused') && ids && ids.length > 0 && ids.every(id) && new Set(ids).size === ids.length ? { kind: method.kind, visualRequirementIds: ids } : null;
}
function requirements(value: unknown, role: GeneralImageModelRequest['role']): readonly GeneralImageRequirementInfo[] | null {
  const values = readDenseDataArray(value, role === 'planner' ? LIMIT.maxLedgerRequirements : LIMIT.maxRequirements);
  if (!values || values.length === 0) return null;
  const parsed = values.map((item) => {
    const entry = readExactDataRecord(item, { required: ['id', 'text'], optional: ['status', 'proof'] });
    if (!entry || !id(entry.id) || !text(entry.text, LIMIT.maxRequirementCharacters)) return null;
    if (role === 'critic') return entry.status === undefined && !Object.hasOwn(entry, 'proof') && !entry.id.startsWith('method-req-') ? { id: entry.id, text: entry.text } : null;
    const proof = entry.proof === undefined ? undefined : parseRequirementProof(entry.proof);
    return typeof entry.status === 'string' && requirementStatuses.includes(entry.status as GeneralImageRequirementStatus) && proof !== null ? { id: entry.id, text: entry.text, status: entry.status as GeneralImageRequirementStatus, ...(proof ? { proof } : {}) } : null;
  });
  if (parsed.some((item) => item === null) || new Set(parsed.map((item) => item!.id)).size !== parsed.length) return null;
  const results = parsed as GeneralImageRequirementInfo[];
  const visualIds = new Set(results.filter(item => !item.proof || item.proof.kind === 'visual').map(item => item.id));
  const host = results.filter(item => item.proof && item.proof.kind !== 'visual');
  if (visualIds.size < 1 || visualIds.size > LIMIT.maxRequirements || host.length > LIMIT.maxMethodRequirements || new Set(host.map(item => item.proof && item.proof.kind !== 'visual' ? `${item.proof.kind}:${[...item.proof.visualRequirementIds].sort().join(',')}` : '')).size !== host.length || host.some(item => item.proof && item.proof.kind !== 'visual' && item.proof.visualRequirementIds.some(reference => !visualIds.has(reference)))) return null;
  return results;
}
function methodRequirements(value: unknown, visualCount: number): readonly GeneralImageMethodRequirement[] | null {
  if (value === undefined || value === null) return [];
  const list = readDenseDataArray(value, LIMIT.maxMethodRequirements);
  if (!list) return null;
  const parsed = list.map(item => {
    const v = readExactDataRecord(item, { required: ['kind', 'visualRequirementIndexes'] });
    const indexes = v ? readDenseDataArray(v.visualRequirementIndexes, LIMIT.maxRequirements) : null;
    return v && (v.kind === 'method-tested' || v.kind === 'method-reused') && indexes && indexes.length > 0 && indexes.every(index => count(index, visualCount - 1)) && new Set(indexes).size === indexes.length ? { kind: v.kind, visualRequirementIndexes: indexes as number[] } : null;
  });
  return parsed.every(item => item !== null) && new Set(parsed.map(item => `${item!.kind}:${[...item!.visualRequirementIndexes].sort((a, b) => a - b).join(',')}`)).size === parsed.length ? parsed as GeneralImageMethodRequirement[] : null;
}

export function parseGeneralImagePixels(value: unknown): GeneralImagePixels | null {
  const v = readExactDataRecord(value, { required: ['width', 'height', 'rgbaBase64'] });
  if (!v || typeof v.width !== 'number' || typeof v.height !== 'number' || typeof v.rgbaBase64 !== 'string') return null;
  const result = { width: v.width, height: v.height, rgbaBase64: v.rgbaBase64 };
  return isValidGeneralImagePixels(result) ? result : null;
}
function assetInfo(value: unknown, withPixels: boolean): GeneralImageAssetInfo | null {
  const v = readExactDataRecord(value, { required: ['id', 'name', 'role', 'width', 'height', ...(withPixels ? ['rgbaBase64'] : [])] });
  if (!v || !id(v.id) || v.id === GENERAL_IMAGE_CONTINUATION_PARENT_ID || !text(v.name, 256) || !['source', 'reference', 'mask'].includes(String(v.role)) || typeof v.width !== 'number' || typeof v.height !== 'number' || generalImageByteLength(v.width, v.height) === null) return null;
  return { id: v.id, name: v.name, role: v.role as GeneralImageAssetInfo['role'], width: v.width, height: v.height };
}
export function parseGeneralImageAsset(value: unknown): GeneralImageAsset | null {
  const info = assetInfo(value, true);
  if (!info || !isExactDataRecord(value)) return null;
  const pixels = parseGeneralImagePixels({ width: value.width, height: value.height, rgbaBase64: value.rgbaBase64 });
  return pixels ? { ...info, ...pixels } : null;
}
export function parseGeneralImageAssets(value: unknown): readonly GeneralImageAsset[] | null {
  const values = readDenseDataArray(value, LIMIT.maxAssets);
  if (!values) return null;
  const assets = values.map(parseGeneralImageAsset);
  if (assets.some((asset) => !asset)) return null;
  const result = assets as GeneralImageAsset[];
  if (new Set(result.map((asset) => asset.id)).size !== result.length || result.filter((asset) => asset.role === 'source' && asset.id === 'source').length !== 1 || result.filter((asset) => asset.role === 'source').length !== 1 || result.filter((asset) => asset.role === 'mask').length > 1 || result.reduce((sum, asset) => sum + asset.width * asset.height, 0) > LIMIT.maxTotalPixels) return null;
  const source = result.find((asset) => asset.role === 'source')!;
  if (result.some((asset) => asset.role === 'mask' && (asset.width !== source.width || asset.height !== source.height))) return null;
  return result;
}
function regionFallback(value: unknown, operation: import('./regionTypes').GeneralImageRegionOperation): import('./types').GeneralImageRegionFallback | null {
  const v = readExactDataRecord(value, { required: ['modelId', 'prompt'] });
  const prompt = v ? parseGeneralImageRegionPrompt(v.prompt) : null;
  return v && typeof v.modelId === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(v.modelId) && prompt?.kind === 'geometric' && prompt.label === undefined && operation.kind === 'segment' && operation.prompt.kind === 'text' ? { modelId: v.modelId, prompt } : null;
}
function initialAction(value: unknown): import('./types').GeneralImageInitialAction | null {
  if (isExactDataRecord(value) && value.kind === 'chain') {
    const chain = regionChainProposal(value);
    return chain && !(chain.edit?.requirementIds?.length) ? chain : null;
  }
  const load = readExactDataRecord(value, { required: ['kind', 'methodId', 'contentDigest'] });
  if (load?.kind === 'method-load' && id(load.methodId) && typeof load.contentDigest === 'string' && /^[a-f0-9]{64}$/.test(load.contentDigest)) return { kind: 'method-load', methodId: load.methodId, contentDigest: load.contentDigest };
  const v = readExactDataRecord(value, { required: ['kind', 'operation', 'explanation'], optional: ['zeroMatchFallback'] });
  const operation = v ? parseGeneralImageRegionOperation(v.operation) : null;
  const fallback = v && operation && v.zeroMatchFallback != null ? regionFallback(v.zeroMatchFallback, operation) : null;
  return v?.kind === 'region' && operation && text(v.explanation) && (v.zeroMatchFallback == null || fallback) ? { kind: 'region', operation, explanation: v.explanation, ...(fallback ? { zeroMatchFallback: fallback } : {}) } : null;
}
export function parseGeneralImageProposal(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageProposal | null {
  if (!isExactDataRecord(value)) return null;
  switch (value.kind) {
    case 'operation-plan':
    case 'operation-cannot': return parseGeneralImageOperationPlanReply(value);
    case 'layer-program-plan':
    case 'layer-program-repair':
    case 'layer-program-diff':
    case 'layer-program-point':
    case 'layer-program-review':
    case 'layer-program-cannot-meet': return parseGeneralImageLayerProgramReply(value);
    case 'chain': return regionChainProposal(value);
    case 'reconcile-requirements': return parseGeneralImageCriteriaRevisionProposal(value);
    case 'diagnostic-candidate': return parseGeneralImageDiagnosticCandidateProposal(value);
    case 'diagnostic-raster': return parseGeneralImageDiagnosticRasterProposal(value);
    case 'method-create': {
      const v = readExactDataRecord(value, { required: ['kind', 'definition', 'invocation', 'parentDigest'], optional: ['requirementIds'] });
      const definition = v ? parseGeneralImageMethodDefinition(v.definition, preparedReferenceCapability, supportSetCapability) : null; const invocation = v ? parseGeneralImageMethodInvocation(v.invocation) : null; const ids = v ? requirementIds(v.requirementIds) : null;
      return v && definition && invocation && ids && (v.parentDigest === null || typeof v.parentDigest === 'string' && /^[a-f0-9]{64}$/.test(v.parentDigest)) ? { kind: 'method-create', definition, invocation, parentDigest: v.parentDigest, requirementIds: ids } : null;
    }
    case 'method-use': {
      const v = readExactDataRecord(value, { required: ['kind', 'methodId', 'contentDigest', 'invocation'], optional: ['requirementIds'] }); const invocation = v ? parseGeneralImageMethodInvocation(v.invocation) : null; const ids = v ? requirementIds(v.requirementIds) : null;
      return v && id(v.methodId) && typeof v.contentDigest === 'string' && /^[a-f0-9]{64}$/.test(v.contentDigest) && invocation && ids ? { kind: 'method-use', methodId: v.methodId, contentDigest: v.contentDigest, invocation, requirementIds: ids } : null;
    }
    case 'method-load': {
      const v = readExactDataRecord(value, { required: ['kind', 'methodId', 'contentDigest'] });
      return v && id(v.methodId) && typeof v.contentDigest === 'string' && /^[a-f0-9]{64}$/.test(v.contentDigest) ? { kind: 'method-load', methodId: v.methodId, contentDigest: v.contentDigest } : null;
    }
    case 'method-retire': {
      const v = readExactDataRecord(value, { required: ['kind', 'methodId', 'contentDigest', 'reason'] });
      return v && id(v.methodId) && typeof v.contentDigest === 'string' && /^[a-f0-9]{64}$/.test(v.contentDigest) && text(v.reason, 500) ? { kind: 'method-retire', methodId: v.methodId, contentDigest: v.contentDigest, reason: v.reason } : null;
    }
    case 'method-request': {
      const v = readExactDataRecord(value, { required: ['kind', 'purpose', 'repairMethodId'] });
      return v && text(v.purpose, 500) && (v.repairMethodId === null || id(v.repairMethodId)) ? { kind: 'method-request', purpose: v.purpose, repairMethodId: v.repairMethodId } : null;
    }
    case 'plan': {
      const v = readExactDataRecord(value, { required: ['kind', 'requirements', 'summary'], optional: ['methodRequirements', 'initialAction', 'difficulty'] });
      const proposed = v ? strings(v.requirements, LIMIT.maxRequirements, LIMIT.maxRequirementCharacters) : null;
      const method = v && proposed ? methodRequirements(v.methodRequirements, proposed.length) : null;
      const action = v && v.initialAction != null ? initialAction(v.initialAction) : null;
      const difficulty = v?.difficulty === undefined || v.difficulty === null
        ? undefined
        : v.difficulty === 'easy' || v.difficulty === 'hard'
          ? v.difficulty
          : null;
      return v && proposed && proposed.length > 0 && method && text(v.summary) && (v.initialAction == null || action) && difficulty !== null ? { kind: 'plan', requirements: proposed, methodRequirements: method, summary: v.summary, ...(difficulty ? { difficulty } : {}), ...(action ? { initialAction: action } : {}) } : null;
    }
    case 'multi-plan': return parseGeneralImageMultiPlanProposal(value);
    case 'batch-critique': return parseGeneralImageBatchCritiqueProposal(value);
    case 'experiment': {
      const v = readExactDataRecord(value, { required: ['kind', 'program', 'explanation'], optional: ['requirementIds', 'targetRegionId', 'input', 'maskRegionIds', 'repairScope'] });
      const ids = v ? requirementIds(v.requirementIds) : null;
      if (v?.maskRegionIds !== undefined && (!maskRegionIds(v.maskRegionIds) || (v.input !== undefined && v.input !== 'repair-integration') || v.targetRegionId != null)) return null;
      if (v?.input !== undefined && (v.input !== 'repair-integration' && v.input !== 'CURRENT' || v.input === 'repair-integration' && v.targetRegionId != null || v.input === 'CURRENT' && !id(v.targetRegionId))) return null;
      if (v?.repairScope !== undefined && (v.input !== 'repair-integration' || (v.repairScope !== 'finding-boxes' && v.repairScope !== 'full-mask'))) return null;
      return v && ids && text(v.program, LIMIT.maxProgramCharacters) && text(v.explanation) && (v.targetRegionId === undefined || v.targetRegionId === null || id(v.targetRegionId)) ? { kind: 'experiment', ...(v.input === 'repair-integration' || v.input === 'CURRENT' ? { input: v.input } : {}), ...(v.repairScope === 'finding-boxes' || v.repairScope === 'full-mask' ? { repairScope: v.repairScope as GeneralImageLocalRepairScope } : {}), program: v.program, explanation: v.explanation, ...(typeof v.targetRegionId === 'string' ? { targetRegionId: v.targetRegionId } : {}), ...(maskRegionIds(v.maskRegionIds) ? { maskRegionIds: Object.freeze([...v.maskRegionIds]) } : {}), requirementIds: ids } : null;
    }
    case 'native-adjustment-step': return parseGeneralImageNativeAdjustmentStepProposal(value);
    case 'image-edit-variants': return parseGeneralImageImageVariantsProposal(value);
    case 'image-edit': {
      const v = readExactDataRecord(value, { required: ['kind', 'prompt', 'sourceAssetId', 'maskAssetId', 'explanation'], optional: ['requirementIds', 'targetRegionId', 'reference'] });
      const ids = v ? requirementIds(v.requirementIds) : null;
      const reference = v?.reference === undefined ? null : parseGeneralImageOriginalReferenceSelection(v.reference);
      if (v?.reference !== undefined && (!reference || !['CURRENT', 'REPAIR'].includes(String(v.sourceAssetId)))) return null;
      return v && ids && text(v.prompt) && id(v.sourceAssetId) && (v.maskAssetId === null || id(v.maskAssetId)) && text(v.explanation) && (v.targetRegionId === undefined || v.targetRegionId === null || id(v.targetRegionId)) && (!['CURRENT', 'REPAIR'].includes(v.sourceAssetId) || v.targetRegionId == null) ? { kind: 'image-edit', ...(reference ? { reference } : {}), prompt: v.prompt, sourceAssetId: v.sourceAssetId, maskAssetId: v.maskAssetId, explanation: v.explanation, ...(typeof v.targetRegionId === 'string' ? { targetRegionId: v.targetRegionId } : {}), requirementIds: ids } : null;
    }
    case 'region': {
      const v = readExactDataRecord(value, { required: ['kind', 'operation', 'explanation'], optional: ['requirementIds', 'zeroMatchFallback'] }); const operation = v ? parseGeneralImageRegionOperation(v.operation) : null; const ids = v ? requirementIds(v.requirementIds) : null;
      const fallback = v && operation && v.zeroMatchFallback != null ? regionFallback(v.zeroMatchFallback, operation) : null;
      return v && operation && ids && text(v.explanation) && (v.zeroMatchFallback == null || fallback) ? { kind: 'region', operation, explanation: v.explanation, requirementIds: ids, ...(fallback ? { zeroMatchFallback: fallback } : {}) } : null;
    }
    case 'compose': {
      const v = readExactDataRecord(value, { required: ['kind', 'plan', 'explanation'], optional: ['requirementIds'] }); const plan = v ? parseGeneralImageCompositionPlan(v.plan) : null; const ids = v ? requirementIds(v.requirementIds) : null;
      return v && plan && ids && text(v.explanation) ? { kind: 'compose', plan, explanation: v.explanation, requirementIds: ids } : null;
    }
    case 'question': {
      const v = readExactDataRecord(value, { required: ['kind', 'question', 'options'] });
      const options = v ? strings(v.options, 4) : null;
      return v && text(v.question) && options ? { kind: 'question', question: v.question, options } : null;
    }
    case 'inspect': {
      const v = readExactDataRecord(value, { required: ['kind', 'views'], optional: ['shortlist'] });
      const views = v ? readDenseDataArray(v.views, LIMIT.maxPlannerInspectionViews) : null;
      if (!v || !views || views.length === 0) return null;
      const parsed = views.map((view) => {
        const entry = readExactDataRecord(view, { required: ['assetId', 'rect'], optional: ['zoom'] });
        const rect = entry ? readExactDataRecord(entry.rect, { required: ['x', 'y', 'width', 'height'] }) : null;
        const x = rect?.x; const y = rect?.y; const width = rect?.width; const height = rect?.height;
        const rawZoom = entry?.zoom;
        const zoom = rawZoom === undefined ? 1 : rawZoom === 1 || rawZoom === 2 ? rawZoom : 0;
        return entry && rect && zoom > 0 && id(entry.assetId) && typeof x === 'number' && typeof y === 'number' && typeof width === 'number' && typeof height === 'number'
          && Number.isSafeInteger(x) && Number.isSafeInteger(y) && Number.isSafeInteger(width) && Number.isSafeInteger(height) && x >= 0 && y >= 0
          && width > 0 && height > 0 && width * zoom <= 512 && height * zoom <= 512
          ? { assetId: entry.assetId, rect: { x, y, width, height }, ...(zoom === 2 ? { zoom: 2 as const } : {}) }
          : null;
      });
      const shortlist = v.shortlist === undefined ? null : readDenseDataArray(v.shortlist, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxCropCandidates);
      const validShortlist = shortlist?.filter((label): label is typeof GENERAL_IMAGE_MULTI_PLAN_LABELS[number] => GENERAL_IMAGE_MULTI_PLAN_LABELS.some(known => known === label));
      if (v.shortlist !== undefined && (validShortlist?.length !== GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxCropCandidates || new Set(validShortlist).size !== validShortlist.length)) return null;
      return parsed.some((view) => !view) ? null : { kind: 'inspect', views: parsed as NonNullable<typeof parsed[number]>[], ...(validShortlist ? { shortlist: Object.freeze(validShortlist) } : {}) };
    }
    case 'round-forecast': {
      const stop = readExactDataRecord(value, { required: ['kind', 'decision', 'reason'] });
      if (stop?.decision === 'stop' && text(stop.reason, 400)) return { kind: 'round-forecast', decision: 'stop', reason: stop.reason };
      const forecast = readExactDataRecord(value, { required: ['kind', 'decision', 'reason', 'findingIds', 'additionalRounds', 'action'], optional: ['base'] });
      if (!forecast || forecast.decision !== 'continue' || !text(forecast.reason, 400) || (forecast.base !== undefined && !isGeneralImageContinuationBase(forecast.base))
        || (forecast.additionalRounds !== 1 && forecast.additionalRounds !== 2 && forecast.additionalRounds !== 3)) return null;
      const findingIds = strings(forecast.findingIds, 12, 80);
      if (!findingIds?.length || !findingIds.every(id) || new Set(findingIds).size !== findingIds.length
        || !isExactDataRecord(forecast.action) || forecast.action.kind === 'round-forecast') return null;
      const action = parseGeneralImageProposalForRole(forecast.action, 'planner', preparedReferenceCapability, supportSetCapability);
      return action && action.kind !== 'round-forecast' && action.kind !== 'critique' && action.kind !== 'batch-critique' && action.kind !== 'verification' && action.kind !== 'finish'
        ? { kind: 'round-forecast', decision: 'continue', reason: forecast.reason, additionalRounds: forecast.additionalRounds, findingIds, ...(isGeneralImageContinuationBase(forecast.base) ? { base: forecast.base } : {}), action }
        : null;
    }
    case 'finish': {
      const v = readExactDataRecord(value, { required: ['kind', 'outcome', 'summary', 'unmet'] });
      const unmet = v ? strings(v.unmet) : null;
      return v && ['complete', 'partial', 'unsupported'].includes(String(v.outcome)) && text(v.summary) && unmet ? { kind: 'finish', outcome: v.outcome as 'complete' | 'partial' | 'unsupported', summary: v.summary, unmet } : null;
    }
    case 'verification': {
      const record = readExactDataRecord(value, { required: ['kind', 'checks'] });
      const checks = record && parseGeneralImageVerificationChecks(record.checks);
      return checks ? { kind: 'verification', checks } : null;
    }
    case 'critique': {
      const v = readExactDataRecord(value, { required: ['kind', 'verdict', 'summary', 'issues'], optional: ['metRequirementIds', 'unmetRequirementIds', 'uncertainReason', 'qualityEvidence', 'branchCheck', 'preservationChecks'] });
      const qualityEvidence = v?.qualityEvidence === undefined ? null : parseGeneralImageQualityEvidence(v.qualityEvidence);
      if (v?.qualityEvidence !== undefined && !qualityEvidence) return null;
      const branchCheck = readExactDataRecord(v?.branchCheck, { required: ['confidence', 'cropObservations'] });
      const confidence = branchCheck?.confidence;
      const cropObservations = branchCheck ? strings(branchCheck.cropObservations, 2, 400) : null;
      if (v?.branchCheck !== undefined && (!cropObservations || (confidence !== 'low' && confidence !== 'medium' && confidence !== 'high'))) return null;
      const preservationChecks: GeneralImagePreservationCheckResult[] = [];
      if (v?.preservationChecks !== undefined) {
        const rows = readDenseDataArray(v.preservationChecks, 4);
        if (!rows?.length) return null;
        for (const raw of rows) {
          const row = readExactDataRecord(raw, { required: ['id', 'result', 'observation'] });
          if (!row || typeof row.id !== 'string' || !/^[a-z][a-z-]{0,39}$/.test(row.id)
            || (row.result !== 'pass' && row.result !== 'fail' && row.result !== 'unclear')
            || typeof row.observation !== 'string' || !row.observation.trim() || row.observation.length > 400
            || preservationChecks.some(check => check.id === row.id) || v.verdict === 'accept' && row.result !== 'pass') return null;
          preservationChecks.push({ id: row.id, result: row.result, observation: row.observation });
        }
      }
      const issues = v ? strings(v.issues) : null;
      const metRequirementIds = v ? requirementIds(v.metRequirementIds) : null;
      const unmetRequirementIds = v ? requirementIds(v.unmetRequirementIds) : null;
      return v && metRequirementIds && unmetRequirementIds && ['accept', 'revise', 'reject', 'uncertain'].includes(String(v.verdict)) && (v.verdict === 'uncertain' ? v.uncertainReason === 'insufficient-evidence' || v.uncertainReason === 'ambiguous-result' : v.uncertainReason === undefined || v.uncertainReason === null) && text(v.summary) && issues ? { kind: 'critique', ...(preservationChecks.length ? { preservationChecks } : {}), ...(qualityEvidence ? { qualityEvidence } : {}), ...(cropObservations && (confidence === 'low' || confidence === 'medium' || confidence === 'high') ? { branchCheck: { confidence, cropObservations } } : {}), verdict: v.verdict as 'accept' | 'revise' | 'reject' | 'uncertain', ...(v.verdict === 'uncertain' ? { uncertainReason: v.uncertainReason as 'insufficient-evidence' | 'ambiguous-result' } : {}), summary: v.summary, issues, metRequirementIds, unmetRequirementIds } : null;
    }
    default: return null;
  }
}
export function parseGeneralImageProposalForRole(value: unknown, role: GeneralImageModelRequest['role'], preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageProposal | null {
  const proposal = parseGeneralImageProposal(value, preparedReferenceCapability, supportSetCapability);
  if (!proposal || (role === 'planner' && (proposal.kind === 'critique' || proposal.kind === 'batch-critique' || proposal.kind === 'verification' || proposal.kind === 'inspect' && proposal.shortlist)) || (role === 'critic' && (proposal.kind !== 'critique' && proposal.kind !== 'batch-critique' && proposal.kind !== 'verification' && proposal.kind !== 'inspect' || proposal.kind === 'inspect' && proposal.views.length > LIMIT.maxInspectionViews))) return null;
  return proposal;
}
function measurement(value: unknown): GeneralImageMeasurement | null {
  const v = readExactDataRecord(value, { required: ['changedPixels', 'totalPixels', 'meanAbsoluteDelta', 'maxOutsideMaskDelta', 'opaquePixels'] });
  if (!v || !count(v.totalPixels, LIMIT.maxPixels) || !count(v.changedPixels, v.totalPixels) || !count(v.opaquePixels, v.totalPixels) || typeof v.meanAbsoluteDelta !== 'number' || !Number.isFinite(v.meanAbsoluteDelta) || v.meanAbsoluteDelta < 0 || v.meanAbsoluteDelta > 255 || !(v.maxOutsideMaskDelta === null || count(v.maxOutsideMaskDelta, 255))) return null;
  return { changedPixels: v.changedPixels, totalPixels: v.totalPixels, meanAbsoluteDelta: v.meanAbsoluteDelta, maxOutsideMaskDelta: v.maxOutsideMaskDelta, opaquePixels: v.opaquePixels };
}
function browserGeometry(value: unknown): GeneralImageBrowserGeometryMeasurement | null {
  const v = readExactDataRecord(value, { required: ['sourceWidth', 'sourceHeight', 'candidateWidth', 'candidateHeight', 'outputWidth', 'outputHeight', 'gridChanged', 'geometricTransform', 'backdropReplaced', 'scale', 'rotation', 'measuredChecks'] });
  const dim = (n: unknown): n is number => count(n, MAX_PROJECT_DIMENSION) && n >= 1;
  const checks = v ? strings(v.measuredChecks, 16, 80) : null;
  const validScale = v && (v.scale === null || (typeof v.scale === 'number' && Number.isFinite(v.scale) && v.scale > 0 && v.scale <= 1024));
  const validRotation = v && (v.rotation === null || (typeof v.rotation === 'number' && Number.isFinite(v.rotation) && v.rotation >= -45 && v.rotation <= 45));
  if (!v || !dim(v.sourceWidth) || !dim(v.sourceHeight) || !dim(v.candidateWidth) || !dim(v.candidateHeight) || !dim(v.outputWidth) || !dim(v.outputHeight)
    || typeof v.gridChanged !== 'boolean' || typeof v.geometricTransform !== 'boolean' || typeof v.backdropReplaced !== 'boolean'
    || !validScale || !validRotation || !checks) return null;
  return Object.freeze({
    sourceWidth: v.sourceWidth, sourceHeight: v.sourceHeight,
    candidateWidth: v.candidateWidth, candidateHeight: v.candidateHeight,
    outputWidth: v.outputWidth, outputHeight: v.outputHeight,
    gridChanged: v.gridChanged, geometricTransform: v.geometricTransform, backdropReplaced: v.backdropReplaced,
    scale: v.scale as number | null, rotation: v.rotation as number | null,
    measuredChecks: Object.freeze([...checks]),
  });
}
function verifiedFacts(value: unknown): GeneralImageVerifiedFacts | null {
  const v = readExactDataRecord(value, {
    required: [
      'dimensionsMatchSource',
      'sourceWidth',
      'sourceHeight',
      'candidateWidth',
      'candidateHeight',
      'totalPixels',
      'changedPixels',
      'sourceAlphaPreserved',
      'alphaMismatchPixels',
      'maxAlphaDelta',
      'permissionMaskPresent',
      'outsidePermissionPreserved',
      'outsidePermissionMismatchPixels',
      'maxOutsidePermissionDelta',
    ],
    optional: ['detailTilesMeasured', 'detailRetainedPercent', 'detailLossTiles'],
  });
  if (
    !v
    || typeof v.dimensionsMatchSource !== 'boolean'
    || !count(v.sourceWidth, LIMIT.maxPixels) || v.sourceWidth < 1
    || !count(v.sourceHeight, LIMIT.maxPixels) || v.sourceHeight < 1
    || !count(v.candidateWidth, LIMIT.maxPixels) || v.candidateWidth < 1
    || !count(v.candidateHeight, LIMIT.maxPixels) || v.candidateHeight < 1
    || v.sourceWidth * v.sourceHeight > LIMIT.maxPixels
    || v.candidateWidth * v.candidateHeight > LIMIT.maxPixels
    || v.dimensionsMatchSource !== (v.sourceWidth === v.candidateWidth && v.sourceHeight === v.candidateHeight)
    || v.totalPixels !== v.sourceWidth * v.sourceHeight
    || !count(v.changedPixels, v.totalPixels)
    || typeof v.sourceAlphaPreserved !== 'boolean'
    || !count(v.alphaMismatchPixels, v.totalPixels)
    || !count(v.maxAlphaDelta, 255)
    || v.sourceAlphaPreserved !== (v.alphaMismatchPixels === 0 && v.maxAlphaDelta === 0)
    || (v.alphaMismatchPixels === 0) !== (v.maxAlphaDelta === 0)
    || typeof v.permissionMaskPresent !== 'boolean'
  ) return null;
  if (!v.permissionMaskPresent) {
    if (v.outsidePermissionPreserved !== null || v.outsidePermissionMismatchPixels !== null || v.maxOutsidePermissionDelta !== null) return null;
  } else if (
    typeof v.outsidePermissionPreserved !== 'boolean'
    || !count(v.outsidePermissionMismatchPixels, v.totalPixels)
    || !count(v.maxOutsidePermissionDelta, 255)
    || v.outsidePermissionPreserved !== (v.outsidePermissionMismatchPixels === 0 && v.maxOutsidePermissionDelta === 0)
    || (v.outsidePermissionMismatchPixels === 0) !== (v.maxOutsidePermissionDelta === 0)
  ) return null;
  // Detail retention is all-or-nothing and only reported for at least one measured tile.
  const detailKeys = ['detailTilesMeasured', 'detailRetainedPercent', 'detailLossTiles'].filter(key => v[key] !== undefined).length;
  if (detailKeys !== 0 && (detailKeys !== 3 || !count(v.detailTilesMeasured, v.totalPixels) || v.detailTilesMeasured < 1 || !count(v.detailRetainedPercent, 100) || !count(v.detailLossTiles, v.detailTilesMeasured) || !v.dimensionsMatchSource)) return null;
  return {
    dimensionsMatchSource: v.dimensionsMatchSource,
    sourceWidth: v.sourceWidth,
    sourceHeight: v.sourceHeight,
    candidateWidth: v.candidateWidth,
    candidateHeight: v.candidateHeight,
    totalPixels: v.totalPixels,
    changedPixels: v.changedPixels,
    sourceAlphaPreserved: v.sourceAlphaPreserved,
    alphaMismatchPixels: v.alphaMismatchPixels,
    maxAlphaDelta: v.maxAlphaDelta,
    permissionMaskPresent: v.permissionMaskPresent,
    outsidePermissionPreserved: v.outsidePermissionPreserved,
    outsidePermissionMismatchPixels: v.outsidePermissionMismatchPixels,
    maxOutsidePermissionDelta: v.maxOutsidePermissionDelta,
    ...(detailKeys === 3 ? { detailTilesMeasured: v.detailTilesMeasured as number, detailRetainedPercent: v.detailRetainedPercent as number, detailLossTiles: v.detailLossTiles as number } : {}),
  };
}
function regionMeasurement(value: unknown): GeneralImageRegionMeasurement | null {
  const v = readExactDataRecord(value, { required: ['regionId', 'sourceSha256', 'candidateSha256', 'maskSha256', 'protectionMaskSha256', 'insidePixels', 'changedInsidePixels', 'maxOutsideRegionDelta', 'meanInsideLumaDelta'] });
  const hash = (item: unknown): item is string => typeof item === 'string' && /^[a-f0-9]{64}$/.test(item);
  if (!v || !id(v.regionId) || !hash(v.sourceSha256) || !hash(v.candidateSha256) || !hash(v.maskSha256) || !(v.protectionMaskSha256 === null || hash(v.protectionMaskSha256))
    || !count(v.insidePixels, LIMIT.maxPixels) || !count(v.changedInsidePixels, v.insidePixels) || !count(v.maxOutsideRegionDelta, 255)) return null;
  const delta = v.meanInsideLumaDelta;
  if (v.insidePixels === 0 ? delta !== null : typeof delta !== 'number' || !Number.isFinite(delta) || delta < -255 || delta > 255) return null;
  return v as unknown as GeneralImageRegionMeasurement;
}
function compositionEvidence(value: unknown): GeneralImageModelRequest['browserCompositionEvidence'] | null {
  const v = readExactDataRecord(value, { required: ['kind', 'sourceSha256', 'candidateSha256', 'editable'] });
  const kinds: readonly NonNullable<GeneralImageModelRequest['browserCompositionEvidence']>['kind'][] = ['masked-adjustment', 'source-cutout', 'text-behind-subject', 'layer-transform', 'native-adjustment-step'];
  const sha = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  return v && typeof v.kind === 'string' && kinds.includes(v.kind as NonNullable<GeneralImageModelRequest['browserCompositionEvidence']>['kind']) && sha(v.sourceSha256) && sha(v.candidateSha256) && v.editable === true ? { kind: v.kind as NonNullable<GeneralImageModelRequest['browserCompositionEvidence']>['kind'], sourceSha256: v.sourceSha256, candidateSha256: v.candidateSha256, editable: true } : null;
}
function journal(value: unknown): GeneralImageJournalEntry | null {
  const v = readExactDataRecord(value, { required: ['sequence', 'stage', 'summary'], optional: ['candidateId', 'measurement'] });
  if (!v || !count(v.sequence) || !['plan', 'experiment', 'review', 'question', 'failure', 'publish'].includes(String(v.stage)) || !text(v.summary, 8000) || (v.candidateId !== undefined && !id(v.candidateId))) return null;
  const measured = v.measurement === undefined ? undefined : measurement(v.measurement);
  if (measured === null) return null;
  return { sequence: v.sequence, stage: v.stage as GeneralImageJournalEntry['stage'], summary: v.summary, ...(v.candidateId === undefined ? {} : { candidateId: v.candidateId as string }), ...(measured ? { measurement: measured } : {}) };
}
function preview(value: unknown, critic: boolean, operation: boolean, verification: boolean): GeneralImagePreview | null {
  const v = readExactDataRecord(value, { required: ['assetId', 'role', 'dataUrl', 'width', 'height'], optional: ['crop'] });
  const overview = critic && v?.crop === undefined && (v?.role === 'source' || v?.role === 'candidate');
  const verificationOverview = verification && v?.crop === undefined;
  const edge = operation ? GENERAL_IMAGE_OPERATION_PREVIEW_EDGE : verificationOverview ? GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE
    : overview ? GENERAL_IMAGE_CRITIC_OVERVIEW_EDGE : GENERAL_IMAGE_PREVIEW_EDGE;
  const dataLimit = operation ? GENERAL_IMAGE_OPERATION_PREVIEW_CHARACTERS : verificationOverview ? GENERAL_IMAGE_VERIFICATION_OVERVIEW_CHARACTERS
    : overview ? GENERAL_IMAGE_CRITIC_OVERVIEW_DATA_URL_LIMIT : GENERAL_IMAGE_PREVIEW_DATA_URL_LIMIT;
  if (!v || !id(v.assetId) || !['source', 'reference', 'candidate', 'region', 'diagnostic', 'diagnostic-output', 'diagnostic-map'].includes(String(v.role)) || !count(v.width, edge) || !count(v.height, edge) || v.width === 0 || v.height === 0 || !text(v.dataUrl, dataLimit) || !generalImagePngDataUrl(v.dataUrl)) return null;
  let crop: GeneralImagePreviewCrop | undefined;
  if (v.crop !== undefined) {
    const rawCrop = readExactDataRecord(v.crop, { required: ['x', 'y', 'width', 'height', 'sourceWidth', 'sourceHeight'], optional: ['zoom'] });
    const x = rawCrop?.x; const y = rawCrop?.y; const width = rawCrop?.width; const height = rawCrop?.height; const sourceWidth = rawCrop?.sourceWidth; const sourceHeight = rawCrop?.sourceHeight;
    const rawZoom = rawCrop?.zoom;
    const zoom = rawZoom === undefined ? 1 : rawZoom === 1 || rawZoom === 2 ? rawZoom : 0;
    if (!rawCrop || zoom === 0 || typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number' || typeof sourceWidth !== 'number' || typeof sourceHeight !== 'number' || !Number.isSafeInteger(x) || !Number.isSafeInteger(y) || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || !Number.isSafeInteger(sourceWidth) || !Number.isSafeInteger(sourceHeight) || x < 0 || y < 0 || width < 1 || height < 1 || width * zoom > 512 || height * zoom > 512 || sourceWidth < 1 || sourceHeight < 1 || x + width > sourceWidth || y + height > sourceHeight || width * zoom !== v.width || height * zoom !== v.height) return null;
    crop = { x, y, width, height, sourceWidth, sourceHeight, ...(zoom === 2 ? { zoom: 2 as const } : {}) };
  }
  return { assetId: v.assetId, role: v.role as GeneralImagePreview['role'], dataUrl: v.dataUrl, width: v.width, height: v.height, ...(crop ? { crop } : {}) };
}
export function parseGeneralImageImageServiceDescriptor(value: unknown): import('./types').GeneralImageImageServiceDescriptor | null {
  const v = readExactDataRecord(value, { required: ['provider', 'model', 'maxCostMicrosPerCall', 'executionRevision'] });
  return v && text(v.provider, 100) && text(v.model, 100) && id(v.executionRevision) && count(v.maxCostMicrosPerCall, 100_000_000) && v.maxCostMicrosPerCall > 0 ? { provider: v.provider, model: v.model, maxCostMicrosPerCall: v.maxCostMicrosPerCall, executionRevision: v.executionRevision } : null;
}
function parseContinuationAdmission(value: unknown): GeneralImageContinuationAdmission | null {
  const record = readExactDataRecord(value, { required: ['bases', 'refusals'] });
  const bases = record && readDenseDataArray(record.bases, GENERAL_IMAGE_CONTINUATION_BASES.length);
  const raw = record && readDenseDataArray(record.refusals, GENERAL_IMAGE_CONTINUATION_BASES.length * GENERAL_IMAGE_CONTINUATION_ACTIONS.length);
  if (!bases?.length || !bases.every(isGeneralImageContinuationBase) || new Set(bases).size !== bases.length || !raw) return null;
  const refusals: GeneralImageContinuationAdmission['refusals'][number][] = [];
  for (const value of raw) {
    const item = readExactDataRecord(value, { required: ['base', 'action', 'reason'] });
    if (!item || !isGeneralImageContinuationBase(item.base) || !bases.includes(item.base)
      || !isGeneralImageContinuationAction(item.action) || !text(item.reason, 240)
      || refusals.some(prior => prior.base === item.base && prior.action === item.action)) return null;
    refusals.push({ base: item.base, action: item.action, reason: item.reason });
  }
  return { bases, refusals };
}

export function parseGeneralImageModelRequest(value: unknown): GeneralImageModelRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'role', 'goal', 'assets', 'journal', 'previews', 'feedback', 'previousProgram', 'shareEvidence', 'remainingExperiments', 'remainingInspections', 'observations', 'userDirections', 'imageServicesAllowed', 'maxImageCostMicros', 'maxModelCostMicros', 'routingPolicyId', 'routing', 'requirements', 'step', 'planAllowed'], optional: ['operationScene', 'layerProgram', 'verification', 'preservationReview', 'glassFallbackPending', 'assignmentId', 'assignmentAllowanceMicros', 'assignmentModelAllowanceMicros', 'assignmentTotalAllowanceMicros', 'imageVariants', 'originalReference', 'originalReferenceAdmission', 'originalReferenceEligible', 'diagnosticCandidate', 'diagnosticCandidateSelection', 'diagnosticCandidateTarget', 'diagnosticCandidates', 'criteriaRevision', 'diagnosticRaster', 'diagnosticRasters', 'continuationReview', 'browserMeasurement', 'browserGeometry', 'browserRegionMeasurement', 'verifiedFacts', 'regions', 'regionCapabilities', 'methods', 'loadedMethod', 'methodLearning', 'methodRegionPreparation', 'methodPreparedReference', 'planRequired', 'planDifficultyAllowed', 'browserCompositionEvidence', 'remainingRegionOperations', 'remainingMethodCreations', 'remainingTaskMs', 'cycleEstimateMs', 'imageService', 'remainingModelCalls', 'maxModelCalls', 'modelCallCapacity', 'collectionBinding', 'workingInput', 'workingReview', 'methodSupportSet', 'nativeAdjustmentStep', 'repairInput', 'localRepairInput', 'currentRegionInput', 'repairReviewVersion', 'qualityEvidence', 'priorOpenFindings', 'multiPlan', 'batchReview', 'batchWorkingReviews', 'branchInspectionPairs', 'roundForecast', 'actionAdmission'] });
  if (!v || v.version !== VERSION || !id(v.taskId) || (v.assignmentId !== undefined && !id(v.assignmentId)) || (v.assignmentAllowanceMicros !== undefined && !count(v.assignmentAllowanceMicros, 100_000_000)) || !count(v.intentEpoch) || (v.role !== 'planner' && v.role !== 'critic') || !text(v.goal, LIMIT.maxGoalCharacters) || !text(v.feedback, 16000, true) || !(v.previousProgram === null || text(v.previousProgram, LIMIT.maxProgramCharacters)) || (v.role === 'critic' && v.previousProgram !== null) || typeof v.shareEvidence !== 'boolean' || typeof v.planAllowed !== 'boolean' || (v.role === 'critic' && v.planAllowed) || !count(v.remainingExperiments, LIMIT.maxExperiments) || !count(v.remainingInspections, LIMIT.maxInspections) || typeof v.imageServicesAllowed !== 'boolean' || !count(v.maxImageCostMicros, 100_000_000) || !count(v.maxModelCostMicros, 100_000_000) || typeof v.routingPolicyId !== 'string' || !/^[a-f0-9]{64}$/.test(v.routingPolicyId)) return null;
  const verification = v.verification === undefined ? null : parseGeneralImageVerificationContext(v.verification);
  if (v.verification !== undefined && (!verification || v.role !== 'critic' || !v.shareEvidence || v.remainingInspections !== 0
    || v.imageServicesAllowed || v.workingReview !== undefined || v.qualityEvidence !== undefined || v.continuationReview !== undefined
    || v.batchReview !== undefined || v.collectionBinding !== undefined || v.preservationReview !== undefined
    || v.repairReviewVersion !== undefined || v.branchInspectionPairs !== undefined)) return null;
  if (v.preservationReview !== undefined && (v.preservationReview !== true || v.role !== 'critic' || !v.shareEvidence || v.collectionBinding !== undefined)) return null;
  if (v.glassFallbackPending !== undefined && (v.glassFallbackPending !== true || v.role !== 'planner')) return null;
  if (v.assignmentModelAllowanceMicros !== undefined || v.assignmentTotalAllowanceMicros !== undefined) {
    if (!id(v.assignmentId) || !/^[a-zA-Z0-9_-]{1,80}$/.test(v.assignmentId)
      || !count(v.assignmentModelAllowanceMicros, 100_000_000) || !count(v.assignmentTotalAllowanceMicros, 100_000_000)
      || v.assignmentModelAllowanceMicros > v.assignmentTotalAllowanceMicros
      || (typeof v.assignmentAllowanceMicros === 'number' ? v.assignmentAllowanceMicros : v.maxImageCostMicros) > v.assignmentTotalAllowanceMicros
      || v.maxModelCostMicros > v.assignmentModelAllowanceMicros || v.maxImageCostMicros > v.assignmentTotalAllowanceMicros
      || v.imageVariants !== undefined) return null;
  }
  const imageVariants = v.imageVariants === undefined ? null : parseGeneralImageImageVariantsCapacity(v.imageVariants);
  if (Object.hasOwn(v, 'imageVariants') && (!imageVariants || v.role !== 'planner' || !v.shareEvidence || !v.imageServicesAllowed || !v.imageService || v.collectionBinding !== undefined || v.loadedMethod != null)) return null;
  const originalReference = v.originalReference === undefined ? null : parseGeneralImageOriginalReferenceCapability(v.originalReference);
  const originalReferenceAdmission = v.originalReferenceAdmission === undefined ? null : parseGeneralImageOriginalReferenceAdmission(v.originalReferenceAdmission);
  if (v.originalReference !== undefined && !originalReference || v.originalReferenceAdmission !== undefined && !originalReferenceAdmission || v.originalReferenceEligible !== undefined && typeof v.originalReferenceEligible !== 'boolean'
    || (v.originalReference !== undefined || v.originalReferenceAdmission !== undefined || v.originalReferenceEligible !== undefined) && (v.role !== 'planner' || !v.imageServicesAllowed)
    || v.originalReferenceEligible === true && (!originalReference?.ready || !v.imageService)) return null;
  const criteriaRevision = v.criteriaRevision === undefined ? null : parseGeneralImageCriteriaRevisionContext(v.criteriaRevision);
  if (v.criteriaRevision !== undefined && (!criteriaRevision || v.role !== 'planner' || criteriaRevision.intentEpoch !== v.intentEpoch || v.planAllowed || v.planRequired === true)) return null;
  const diagnosticCandidate = v.diagnosticCandidate === undefined ? null : parseGeneralImageDiagnosticCandidateCapability(v.diagnosticCandidate);
  const diagnosticCandidateSelection = v.diagnosticCandidateSelection === undefined ? null : parseGeneralImageDiagnosticCandidateSelection(v.diagnosticCandidateSelection);
  const diagnosticCandidateTarget = v.diagnosticCandidateTarget === undefined ? null : parseGeneralImageDiagnosticCandidateTarget(v.diagnosticCandidateTarget);
  const rawDiagnosticCandidates = v.diagnosticCandidates === undefined ? [] : readDenseDataArray(v.diagnosticCandidates, GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS.maxRetained);
  const diagnosticCandidates = rawDiagnosticCandidates?.map(parseGeneralImageDiagnosticCandidateDescriptor);
  if (v.diagnosticCandidate !== undefined && !diagnosticCandidate || v.diagnosticCandidateSelection !== undefined && !diagnosticCandidateSelection || v.diagnosticCandidateTarget !== undefined && !diagnosticCandidateTarget
    || !diagnosticCandidates || diagnosticCandidates.some(record => !record || record.taskId !== v.taskId || record.intentEpoch !== v.intentEpoch) || new Set(diagnosticCandidates.map(record => record?.id)).size !== diagnosticCandidates.length
    || [v.diagnosticCandidate, v.diagnosticCandidateSelection, v.diagnosticCandidateTarget, v.diagnosticCandidates].some(value => value !== undefined) && (!diagnosticCandidate || v.role !== 'planner' || !v.shareEvidence)
    || diagnosticCandidates.length > 0 && !diagnosticCandidateTarget) return null;
  if (diagnosticCandidateSelection && diagnosticCandidateTarget && (diagnosticCandidateSelection.outputId !== diagnosticCandidateTarget.outputId || diagnosticCandidateSelection.scopeDigest !== diagnosticCandidateTarget.scopeDigest || diagnosticCandidateSelection.observationRevision !== diagnosticCandidateTarget.observationRevision || diagnosticCandidateSelection.pixels.width !== diagnosticCandidateTarget.width || diagnosticCandidateSelection.pixels.height !== diagnosticCandidateTarget.height)) return null;
  const diagnosticRaster = v.diagnosticRaster === undefined ? null : parseGeneralImageDiagnosticRasterCapability(v.diagnosticRaster);
  const rawDiagnosticRasters = v.diagnosticRasters === undefined ? [] : readDenseDataArray(v.diagnosticRasters, GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS.maxRetained);
  const diagnosticRasters = rawDiagnosticRasters?.map(parseGeneralImageDiagnosticRasterDescriptor);
  if (v.diagnosticRaster !== undefined && !diagnosticRaster || !diagnosticRasters || diagnosticRasters.some(record => !record || record.id.startsWith(GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_MAP_PREFIX) || record.id.startsWith(GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_OUTPUT_PREFIX) || record.taskId !== v.taskId || record.intentEpoch !== v.intentEpoch) || new Set(diagnosticRasters.map(record => record?.id)).size !== diagnosticRasters.length
    || (v.diagnosticRaster !== undefined || v.diagnosticRasters !== undefined) && (v.role !== 'planner' || !v.shareEvidence)) return null;
  const qualityEvidence = v.qualityEvidence === undefined ? null : parseGeneralImageQualityReviewContext(v.qualityEvidence);
  if (v.qualityEvidence !== undefined && (!qualityEvidence || v.role !== 'critic' || !v.shareEvidence || qualityEvidence.taskId !== v.taskId || qualityEvidence.intentEpoch !== v.intentEpoch)) return null;
  const multiPlan = v.multiPlan === undefined ? null : parseGeneralImageMultiPlanPlanningContext(v.multiPlan);
  if (v.multiPlan !== undefined && (!multiPlan || v.role !== 'planner' || !v.shareEvidence || v.collectionBinding !== undefined || v.loadedMethod != null)) return null;
  const forecast = v.roundForecast === undefined ? null : readExactDataRecord(v.roundForecast, { required: ['openFindingIds', 'maxAdditionalRounds', 'requiresNewStrategy'], optional: ['admission'] });
  const forecastIds = forecast ? strings(forecast.openFindingIds, 12, 80) : null;
  const forecastMax = forecast?.maxAdditionalRounds;
  const forecastAdmission = parseContinuationAdmission(forecast?.admission);
  const roundForecast: GeneralImageModelRequest['roundForecast'] | null = forecastIds && forecastIds.every(id) && new Set(forecastIds).size === forecastIds.length
    && (forecastMax === 0 || forecastMax === 1 || forecastMax === 2 || forecastMax === 3)
    && typeof forecast?.requiresNewStrategy === 'boolean' && (forecast.admission === undefined || forecastAdmission !== null)
    ? { openFindingIds: forecastIds, maxAdditionalRounds: forecastMax, requiresNewStrategy: forecast.requiresNewStrategy, ...(forecastAdmission ? { admission: forecastAdmission } : {}) }
    : null;
  if (v.roundForecast !== undefined && (!roundForecast || v.role !== 'planner' || v.shareEvidence !== true || v.criteriaRevision !== undefined
    || v.planRequired === true || v.collectionBinding !== undefined || v.loadedMethod != null)) return null;
  const actionAdmission = parseContinuationAdmission(v.actionAdmission);
  if (v.actionAdmission !== undefined && (!actionAdmission || roundForecast || v.role !== 'planner' || !v.shareEvidence || v.criteriaRevision !== undefined || v.planRequired === true)) return null;
  const branchInspectionPairs = v.branchInspectionPairs;
  if (branchInspectionPairs !== undefined && (!count(branchInspectionPairs, 2) || branchInspectionPairs === 0 || v.role !== 'critic'
    || v.shareEvidence !== true || v.batchReview !== undefined || v.collectionBinding !== undefined || v.remainingInspections !== 0)) return null;
  const batchReview = v.batchReview === undefined ? null : parseGeneralImageBatchReviewContext(v.batchReview);
  if (v.batchReview !== undefined && (!batchReview || v.role !== 'critic' || !v.shareEvidence || v.collectionBinding !== undefined)) return null;
  const rawBatchWorkingReviews = v.batchWorkingReviews === undefined ? null : readDenseDataArray(v.batchWorkingReviews, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxPlans);
  const batchWorkingReviews: readonly GeneralImageBatchWorkingReviewBinding[] | null = (() => {
    if (v.batchWorkingReviews === undefined) return null;
    if (!rawBatchWorkingReviews || rawBatchWorkingReviews.length === 0 || !batchReview || v.role !== 'critic' || !v.shareEvidence || v.workingReview !== undefined || v.collectionBinding !== undefined || v.browserCompositionEvidence !== undefined) return null;
    const seenLabels = new Set<string>();
    const seenIds = new Set<string>();
    const seenOutputs = new Set<string>();
    const parsed: GeneralImageBatchWorkingReviewBinding[] = [];
    for (const item of rawBatchWorkingReviews) {
      const entry = readExactDataRecord(item, { required: ['label', 'candidateId', 'outputId', 'scopeDigest', 'candidatePixelDigest'] });
      if (!entry || typeof entry.label !== 'string' || !(GENERAL_IMAGE_MULTI_PLAN_LABELS as readonly string[]).includes(entry.label) || seenLabels.has(entry.label)) return null;
      if (!id(entry.candidateId) || seenIds.has(entry.candidateId) || !id(entry.outputId) || seenOutputs.has(entry.outputId)) return null;
      if (typeof entry.scopeDigest !== 'string' || !/^[a-f0-9]{64}$/.test(entry.scopeDigest)) return null;
      if (typeof entry.candidatePixelDigest !== 'string' || !/^[a-f0-9]{64}$/.test(entry.candidatePixelDigest)) return null;
      if (!batchReview.candidates.some(cand => cand.label === entry.label && cand.candidateId === entry.candidateId)) return null;
      seenLabels.add(entry.label);
      seenIds.add(entry.candidateId);
      seenOutputs.add(entry.outputId);
      parsed.push(Object.freeze({
        label: entry.label as GeneralImageMultiPlanLabel,
        candidateId: entry.candidateId,
        outputId: entry.outputId,
        scopeDigest: entry.scopeDigest,
        candidatePixelDigest: entry.candidatePixelDigest,
      }));
    }
    return Object.freeze(parsed);
  })();
  if (v.batchWorkingReviews !== undefined && !batchWorkingReviews) return null;
  const repairInput = v.repairInput === undefined ? null : parseGeneralImageRepairInputPlanningContext(v.repairInput);
  const localRepairInput = v.localRepairInput === undefined ? null : parseGeneralImageLocalRepairInputPlanningContext(v.localRepairInput);
  const currentRegionInput = v.currentRegionInput === undefined ? null : parseGeneralImageCurrentRegionInputCapability(v.currentRegionInput);
  if (v.currentRegionInput !== undefined && (!currentRegionInput || v.role !== 'planner' || !v.shareEvidence || v.collectionBinding !== undefined || v.loadedMethod != null || v.planRequired === true)) return null;
  if (v.localRepairInput !== undefined && (!localRepairInput || v.role !== 'planner' || !v.shareEvidence || v.collectionBinding !== undefined || v.loadedMethod != null || v.planRequired === true)) return null;
  if (v.repairInput !== undefined && (!repairInput || v.role !== 'planner' || !v.shareEvidence || v.collectionBinding !== undefined)) return null;
  if (v.repairReviewVersion !== undefined && (v.repairReviewVersion !== GENERAL_IMAGE_REPAIR_INPUT_SCHEMA || v.role !== 'critic' || !v.shareEvidence || (v.workingReview === undefined && v.batchWorkingReviews === undefined))) return null;
  const nativeAdjustmentStep = v.nativeAdjustmentStep === undefined ? null : parseGeneralImageNativeAdjustmentStepPlanningContext(v.nativeAdjustmentStep);
  if (v.nativeAdjustmentStep !== undefined && (v.role !== 'planner' || !v.shareEvidence || !nativeAdjustmentStep)) return null;
  const workingInput = v.workingInput === undefined ? null : parseGeneralImageWorkingInputCapability(v.workingInput);
  const continuationReview = v.continuationReview === undefined ? null : parseGeneralImageContinuationReviewBinding(v.continuationReview);
  if (v.continuationReview !== undefined && (!continuationReview || v.role !== 'critic' || !v.shareEvidence || v.workingReview === undefined)) return null;
  const workingReview = v.workingReview === undefined ? null : parseGeneralImageWorkingReviewBinding(v.workingReview);
  if (v.workingInput !== undefined && (v.role !== 'planner' || !workingInput) || v.workingReview !== undefined && (v.role !== 'critic' || !v.shareEvidence || !workingReview || v.collectionBinding !== undefined || v.browserCompositionEvidence !== undefined)) return null;
  const imageService = v.imageService === undefined ? null : parseGeneralImageImageServiceDescriptor(v.imageService);
  if (v.imageService !== undefined && !imageService) return null;
  if (v.planRequired !== undefined && (typeof v.planRequired !== 'boolean' || v.role !== 'planner' || v.planRequired && !v.planAllowed)) return null;
  if (v.planDifficultyAllowed !== undefined && (typeof v.planDifficultyAllowed !== 'boolean' || v.role !== 'planner' || (v.planDifficultyAllowed && !v.planAllowed))) return null;
  const browserCompositionEvidence = v.browserCompositionEvidence === undefined ? null : compositionEvidence(v.browserCompositionEvidence);
  if (v.browserCompositionEvidence !== undefined && (!browserCompositionEvidence || v.role !== 'critic' || !v.shareEvidence)) return null;
  if (Object.hasOwn(v, 'remainingRegionOperations') && (v.role !== 'planner' || !count(v.remainingRegionOperations, GENERAL_IMAGE_REGION_LIMITS.maxRegionOperations))) return null;
  if (Object.hasOwn(v, 'remainingMethodCreations') && (v.role !== 'planner' || !count(v.remainingMethodCreations, GENERAL_IMAGE_METHOD_LIMITS.createdVersions))) return null;
  if (['remainingTaskMs', 'cycleEstimateMs'].some(key => Object.hasOwn(v, key) && (v.role !== 'planner' || !count(v[key], LIMIT.taskTimeoutMs)))) return null;
  const priorFindings = v.priorOpenFindings === undefined ? null : priorOpenFindings(v.priorOpenFindings);
  if (v.priorOpenFindings !== undefined && (!priorFindings || (v.role !== 'critic' && v.role !== 'planner'))) return null;
  if (Object.hasOwn(v, 'maxModelCalls') && !isGeneralImageModelCallCap(v.maxModelCalls)) return null;
  if (Object.hasOwn(v, 'remainingModelCalls') && (v.role !== 'planner' || !count(v.remainingModelCalls, generalImageModelCallCap(v.maxModelCalls as number | undefined)))) return null;
  const modelCallCapacity = v.modelCallCapacity === undefined ? null : parseGeneralImageModelCallCapacity(v.modelCallCapacity);
  if (Object.hasOwn(v, 'modelCallCapacity') && (!modelCallCapacity || v.role !== 'planner' || modelCallCapacity.remainingGlobalCalls > generalImageModelCallCap(v.maxModelCalls as number | undefined) || v.remainingModelCalls !== undefined && v.remainingModelCalls !== modelCallCapacity.remainingPlannerCalls)) return null;
  const collectionRaw = v.collectionBinding === undefined ? null : readExactDataRecord(v.collectionBinding, { required: ['collectionId', 'manifestDigest', 'admissionId', 'executionEpoch', 'memberId', 'attemptId', 'candidatePixelDigest'], optional: ['referenceSetDigest'] });
  const collectionBinding = collectionRaw ? parseGeneralImageCollectionExecutionBinding({ ...Object.fromEntries(['collectionId', 'manifestDigest', 'admissionId', 'executionEpoch', 'memberId', 'attemptId'].map(key => [key, collectionRaw[key]])), ...(collectionRaw.referenceSetDigest === undefined ? {} : { referenceSetDigest: collectionRaw.referenceSetDigest }) }) : null;
  if (v.collectionBinding !== undefined && (v.role !== 'critic' || !v.shareEvidence || !collectionBinding || !collectionRaw || typeof collectionRaw.candidatePixelDigest !== 'string' || !/^[a-f0-9]{64}$/.test(collectionRaw.candidatePixelDigest))) return null;
  const routing = parseGeneralImageRouting(v.routing);
  if (!routing || (v.role === 'critic' ? routing.route !== 'critic' && routing.route !== 'expert-critic' : routing.route !== 'routine' && routing.route !== 'repair') || modelCallCapacity && modelCallCapacity.plannerRoute !== routing.route) return null;
  const methodSupportSet = v.methodSupportSet === undefined ? null : parseGeneralImageMethodSupportSetCapability(v.methodSupportSet);
  if (v.methodSupportSet !== undefined && (v.role !== 'planner' || !methodSupportSet)) return null;
  const methodPreparedReference = v.methodPreparedReference === undefined ? null : parseGeneralImageMethodPreparedReferenceCapability(v.methodPreparedReference);
  if (v.methodPreparedReference !== undefined && (v.role !== 'planner' || !methodPreparedReference)) return null;
  const rawMethods = v.methods === undefined ? [] : readDenseDataArray(v.methods, GENERAL_IMAGE_METHOD_LIMITS.catalogMethods); const methods = rawMethods?.map(parseGeneralImageMethodMetadata); const loadedMethod = v.loadedMethod === undefined || v.loadedMethod === null ? null : parseGeneralImageMethodVersion(v.loadedMethod, methodPreparedReference, methodSupportSet);
  if (!methods || methods.some(method => method === null) || (v.loadedMethod != null && !loadedMethod) || (v.role === 'critic' && (v.methods !== undefined || v.loadedMethod !== undefined)) || (loadedMethod && !methods.some(method => method?.methodId === loadedMethod.methodId && method.contentDigest === loadedMethod.contentDigest))) return null;
  const methodLearning = v.methodLearning === undefined ? null : parseGeneralImageMethodLearningProjection(v.methodLearning, methods as NonNullable<typeof methods[number]>[]);
  if (v.methodLearning !== undefined && (v.role !== 'planner' || !methodLearning)) return null;
  const methodRegionPreparation = v.methodRegionPreparation === undefined ? null : parseGeneralImageMethodRegionPreparationCapability(v.methodRegionPreparation);
  if (v.methodRegionPreparation !== undefined && (v.role !== 'planner' || !methodRegionPreparation)) return null;
  const rawAssets = readDenseDataArray(v.assets, LIMIT.maxAssets); const rawJournal = readDenseDataArray(v.journal, LIMIT.maxHistory); const rawPreviews = readDenseDataArray(v.previews, LIMIT.maxAssets + 1 + LIMIT.maxInspections * LIMIT.maxInspectionViews); const rawObservations = readDenseDataArray(v.observations, LIMIT.maxHistory); const rawRegions = v.regions === undefined ? [] : readDenseDataArray(v.regions, 12); const capabilities = v.regionCapabilities === undefined ? [] : regionCapabilities(v.regionCapabilities); const userDirections = strings(v.userDirections, LIMIT.maxHistory, LIMIT.maxGoalCharacters * 2 + 64); const requestRequirements = requirements(v.requirements, v.role); const browserMeasurement = v.browserMeasurement === undefined || v.browserMeasurement === null ? null : measurement(v.browserMeasurement); const parsedBrowserGeometry = v.browserGeometry === undefined || v.browserGeometry === null ? null : browserGeometry(v.browserGeometry); const browserRegionMeasurement = v.browserRegionMeasurement === undefined || v.browserRegionMeasurement === null ? null : regionMeasurement(v.browserRegionMeasurement); const parsedVerifiedFacts = v.shareEvidence === true && v.verifiedFacts !== undefined && v.verifiedFacts !== null ? verifiedFacts(v.verifiedFacts) : null;
  if (!rawAssets || !rawJournal || !rawPreviews || !rawObservations || !rawRegions || !capabilities || !userDirections || !requestRequirements || browserMeasurement === null && v.browserMeasurement !== undefined && v.browserMeasurement !== null || v.role === 'planner' && browserMeasurement !== null || (parsedBrowserGeometry === null && v.browserGeometry !== undefined && v.browserGeometry !== null) || (parsedBrowserGeometry !== null && (v.role !== 'critic' || !v.shareEvidence)) || (browserRegionMeasurement === null && v.browserRegionMeasurement !== undefined && v.browserRegionMeasurement !== null) || (browserRegionMeasurement !== null && (v.role !== 'critic' || !v.shareEvidence)) || !count(v.step, LIMIT.maxAssignmentTasks) || v.step < 1) return null;
  const assets = rawAssets.map((a) => assetInfo(a, false)); const entries = rawJournal.map(journal); const previews = rawPreviews.map(item => preview(item, v.role === 'critic' && v.shareEvidence === true && v.batchReview === undefined && v.collectionBinding === undefined, v.operationScene !== undefined || v.layerProgram !== undefined, verification !== null));
  // Verified facts are advisory host evidence: malformed, unshared, or inconsistent facts are dropped, never a refusal.
  const operationScene = v.operationScene === undefined ? null : parseGeneralImageOperationScene(v.operationScene);
  const layerProgram = v.layerProgram === undefined ? null : parseGeneralImageLayerProgramContext(v.layerProgram);
  if (v.layerProgram !== undefined && (!layerProgram || v.role !== 'planner' || v.operationScene !== undefined
    || v.planRequired === true || v.collectionBinding !== undefined)) return null;
  if (v.operationScene !== undefined && (!operationScene || v.role !== 'planner' || v.shareEvidence !== true
    || v.intentEpoch !== 0 || v.step !== 1 || routing.route !== 'routine' || v.planRequired === true
    || v.collectionBinding !== undefined || v.originalReferenceAdmission !== undefined || userDirections.length !== 0
    || assets.filter(asset => asset?.role === 'source').length !== 1 || assets.some(asset => asset?.role === 'mask')
    || assets.filter(asset => asset?.role === 'reference').length !== Number(operationScene.logoReference)
    || rawPreviews.length !== 1 || previews[0]?.crop || previews[0]?.role !== 'source'
    || !assets.some(asset => asset?.role === 'source' && asset.id === previews[0]?.assetId
      && asset.width === operationScene.working.width && asset.height === operationScene.working.height))) return null;
  const admittedVerifiedFacts = parsedVerifiedFacts && assets.some(asset => asset?.role === 'source' && asset.width === parsedVerifiedFacts.sourceWidth && asset.height === parsedVerifiedFacts.sourceHeight) && parsedVerifiedFacts.permissionMaskPresent === assets.some(asset => asset?.role === 'mask') ? parsedVerifiedFacts : null;
  if ((localRepairInput || currentRegionInput) && (assets.some(asset => asset?.role === 'reference') || requestRequirements.some(requirement => requirement.proof && requirement.proof.kind !== 'visual'))) return null;
  if (collectionBinding && !validCollectionAssets(assets, collectionBinding.referenceSetDigest !== undefined)) return null;
  if (collectionBinding && (collectionBinding.referenceSetDigest !== undefined ? !previews.some(item => item?.role === 'reference' && item.assetId === 'collection-reference' && item.crop === undefined) : previews.some(item => item?.role === 'reference'))) return null;
  const observations = rawObservations.map(observation); const regions = rawRegions.map(parseGeneralImageRegionReference);
  if (assets.some((a) => !a) || entries.some((e) => !e) || previews.some((p) => !p) || observations.some((item) => !item) || regions.some(region => region === null)) return null;
  if (verification && (!generalImageVerificationPreviewsAllowed(previews.filter(item => item !== null), assets.filter(item => item !== null))
    || !generalImageVerificationRubric({ goal: v.goal as string, userDirections, verification }).length)) return null;
  if (originalReference && (!imageService || originalReference.executionRevision !== imageService.executionRevision)
    || originalReferenceAdmission && (!originalReference || originalReferenceAdmission.recipientDigest !== originalReference.recipientDigest || JSON.stringify(originalReferenceAdmission.imageService) !== JSON.stringify(imageService)
      || !assets.some(asset => asset?.role === 'source' && asset.id === originalReferenceAdmission.sourceAssetId && asset.width === originalReferenceAdmission.width && asset.height === originalReferenceAdmission.height))) return null;
  const diagnosticSource = assets.find(asset => asset?.role === 'source');
  if (diagnosticCandidateTarget && (!diagnosticSource || diagnosticCandidateTarget.width !== diagnosticSource.width || diagnosticCandidateTarget.height !== diagnosticSource.height)
    || diagnosticCandidateSelection && (!diagnosticSource || diagnosticCandidateSelection.pixels.width !== diagnosticSource.width || diagnosticCandidateSelection.pixels.height !== diagnosticSource.height || assets.reduce((sum, asset) => sum + (asset ? asset.width * asset.height : 0), diagnosticCandidateSelection.pixels.width * diagnosticCandidateSelection.pixels.height) > LIMIT.maxTotalPixels)
    || diagnosticCandidates.length + diagnosticRasters.length > GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS.maxRetained) return null;
  if (diagnosticCandidates.some(record => !record || !diagnosticCandidateTarget || !diagnosticSource || record.sourceWidth !== diagnosticSource.width || record.sourceHeight !== diagnosticSource.height
    || record.basis.outputId !== diagnosticCandidateTarget.outputId || record.basis.scopeDigest !== diagnosticCandidateTarget.scopeDigest || record.basis.observationRevision !== diagnosticCandidateTarget.observationRevision || record.basis.observedPixelDigest !== diagnosticCandidateTarget.observedPixelDigest || record.basis.observedPngDigest !== diagnosticCandidateTarget.observedPngDigest)) return null;
  for (const item of previews) {
    if (!item) continue;
    const map = item.role === 'diagnostic-map', observed = item.role === 'diagnostic-output';
    if (!map && !observed) { if (item.assetId.startsWith(GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_MAP_PREFIX) || item.assetId.startsWith(GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_OUTPUT_PREFIX)) return null; continue; }
    const matching = diagnosticCandidates.filter(record => record && (map ? record.id === item.assetId : record.basis.basisId === item.assetId));
    if (!diagnosticCandidate || !matching.some(record => record && item.width === record.width && item.height === record.height && item.crop && item.crop.x === record.rect.x && item.crop.y === record.rect.y && item.crop.width === record.rect.width && item.crop.height === record.rect.height && item.crop.sourceWidth === record.sourceWidth && item.crop.sourceHeight === record.sourceHeight)) return null;
  }
  if (diagnosticRasters.length && !assets.some(asset => asset?.role === 'source' && diagnosticRasters.every(record => record?.sourceWidth === asset.width && record.sourceHeight === asset.height))) return null;
  if (previews.some(item => {
    if (!item || item.role !== 'diagnostic') return false;
    const record = diagnosticRasters.find(record => record?.id === item.assetId), crop = item.crop;
    return v.role !== 'planner' || !v.shareEvidence || !record || !crop || crop.sourceWidth !== record.sourceWidth || crop.sourceHeight !== record.sourceHeight || crop.x < record.rect.x || crop.y < record.rect.y || crop.x + crop.width > record.rect.x + record.rect.width || crop.y + crop.height > record.rect.y + record.rect.height;
  })) return null;
  if (previews.some(item => item && item.role !== 'diagnostic' && item.role !== 'diagnostic-output' && item.role !== 'diagnostic-map' && (item.assetId.startsWith('diagnostic-') || diagnosticRasters.some(record => record?.id === item.assetId)))) return null;
  if (previews.some(item => item?.assetId === GENERAL_IMAGE_CONTINUATION_PARENT_ID)) return null;
  if (continuationReview) {
    const source = assets.find(asset => asset?.role === 'source');
    const parent = continuationReview.parent;
    if (!source || !workingReview || continuationReview.parentOutputId === workingReview.outputId || parent.width !== source.width || parent.height !== source.height || parent.width !== workingReview.candidate.width || parent.height !== workingReview.candidate.height || assets.reduce((sum, asset) => sum + (asset ? asset.width * asset.height : 0), 0) + parent.width * parent.height + workingReview.candidate.width * workingReview.candidate.height > LIMIT.maxTotalPixels) return null;
  }
  if (qualityEvidence && !assets.some(asset => asset?.role === 'source' && asset.width === qualityEvidence.sourceWidth && asset.height === qualityEvidence.sourceHeight)) return null;
  if (qualityEvidence && browserCompositionEvidence && (qualityEvidence.sourceSha256 !== browserCompositionEvidence.sourceSha256 || qualityEvidence.candidateSha256 !== browserCompositionEvidence.candidateSha256)) return null;
  if (qualityEvidence && browserRegionMeasurement && (qualityEvidence.sourceSha256 !== browserRegionMeasurement.sourceSha256 || qualityEvidence.candidateSha256 !== browserRegionMeasurement.candidateSha256)) return null;
  if (v.role === 'critic' && (entries.length > 0 || observations.length > 0)) return null;
  if (!v.shareEvidence && observations.some((item) => item !== null && 'report' in item)) return null;
  if (!v.shareEvidence && (regions.length > 0 || previews.some(item => item?.role === 'region'))) return null;
  if (browserRegionMeasurement && !regions.some(region => region?.id === browserRegionMeasurement.regionId && region.taskId === v.taskId && region.intentEpoch === v.intentEpoch && region.sourceSha256 === browserRegionMeasurement.sourceSha256 && region.maskSha256 === browserRegionMeasurement.maskSha256 && browserRegionMeasurement.insidePixels <= region.width * region.height && (browserRegionMeasurement.insidePixels < region.width * region.height || browserRegionMeasurement.maxOutsideRegionDelta === 0))) return null;
  if (previews.some(item => item?.role === 'region' && !regions.some(region => region?.id === item.assetId && region.overlayPreviewId === item.assetId))) return null;
  if (criteriaRevision && !userDirections.includes(criteriaRevision.direction)) return null;
  if (typeof branchInspectionPairs === 'number') {
    const crops = previews.filter(item => item?.crop);
    const pairs = crops.filter(item => item?.role === 'candidate' && item.crop?.zoom === undefined && crops.some(peer =>
      peer?.role === 'source' && JSON.stringify(peer.crop) === JSON.stringify(item.crop)));
    if (crops.length !== branchInspectionPairs * 2 || pairs.length !== branchInspectionPairs
      || new Set(pairs.map(item => JSON.stringify(item?.crop))).size !== branchInspectionPairs) return null;
  }
  if (batchReview) {
    const source = assets.find(asset => asset?.role === 'source');
    const crops = previews.filter(item => item?.crop);
    const shortlisted = batchReview.shortlistedCandidateIds;
    if (shortlisted && v.remainingInspections !== 0 || crops.length > 0 && !shortlisted) return null;
    const sameCrop = (a: GeneralImagePreviewCrop | undefined, b: GeneralImagePreviewCrop | undefined) => a && b
      && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.zoom === b.zoom;
    const candidateCrops = crops.filter(item => item?.role === 'candidate' && shortlisted?.includes(item.assetId));
    const sourceCrops = crops.filter(item => item?.role === 'source' && item.assetId === source?.id);
    if (crops.length !== candidateCrops.length + sourceCrops.length
      || sourceCrops.some(item => !candidateCrops.some(other => sameCrop(item?.crop, other?.crop)))
      || candidateCrops.some(item => !sourceCrops.some(other => sameCrop(item?.crop, other?.crop)))) return null;
  }
  if (parsedBrowserGeometry && !assets.some(asset => asset?.role === 'source' && asset.width === parsedBrowserGeometry.sourceWidth && asset.height === parsedBrowserGeometry.sourceHeight)) return null;
  const result: GeneralImageModelRequest = { version: VERSION, ...(operationScene ? { operationScene } : {}), ...(layerProgram ? { layerProgram } : {}), ...(verification ? { verification } : {}), ...(v.preservationReview === true ? { preservationReview: true as const } : {}), ...(v.glassFallbackPending === true ? { glassFallbackPending: true as const } : {}), ...(typeof v.assignmentId === 'string' ? { assignmentId: v.assignmentId } : {}), ...(typeof v.assignmentAllowanceMicros === 'number' ? { assignmentAllowanceMicros: v.assignmentAllowanceMicros } : {}), ...(typeof v.assignmentModelAllowanceMicros === 'number' && typeof v.assignmentTotalAllowanceMicros === 'number' ? { assignmentModelAllowanceMicros: v.assignmentModelAllowanceMicros, assignmentTotalAllowanceMicros: v.assignmentTotalAllowanceMicros } : {}), ...(imageVariants ? { imageVariants } : {}), ...(originalReference ? { originalReference } : {}), ...(originalReferenceAdmission ? { originalReferenceAdmission } : {}), ...(typeof v.originalReferenceEligible === 'boolean' ? { originalReferenceEligible: v.originalReferenceEligible } : {}), ...(diagnosticCandidate ? { diagnosticCandidate } : {}), ...(diagnosticCandidateSelection ? { diagnosticCandidateSelection } : {}), ...(diagnosticCandidateTarget ? { diagnosticCandidateTarget } : {}), ...(diagnosticCandidates.length ? { diagnosticCandidates: diagnosticCandidates as NonNullable<typeof diagnosticCandidates[number]>[] } : {}), ...(criteriaRevision ? { criteriaRevision } : {}), ...(diagnosticRaster ? { diagnosticRaster } : {}), ...(diagnosticRasters.length ? { diagnosticRasters: diagnosticRasters as NonNullable<typeof diagnosticRasters[number]>[] } : {}), taskId: v.taskId, intentEpoch: v.intentEpoch, role: v.role, ...(continuationReview ? { continuationReview } : {}), ...(qualityEvidence ? { qualityEvidence } : {}), ...(multiPlan ? { multiPlan } : {}), ...(batchReview ? { batchReview } : {}), ...(typeof branchInspectionPairs === 'number' ? { branchInspectionPairs } : {}), ...(roundForecast ? { roundForecast } : {}), ...(actionAdmission ? { actionAdmission } : {}), ...(batchWorkingReviews ? { batchWorkingReviews } : {}), ...(priorFindings ? { priorOpenFindings: priorFindings } : {}), ...(repairInput ? { repairInput } : {}), ...(localRepairInput ? { localRepairInput } : {}), ...(currentRegionInput ? { currentRegionInput } : {}), ...(v.repairReviewVersion === GENERAL_IMAGE_REPAIR_INPUT_SCHEMA ? { repairReviewVersion: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } : {}), ...(nativeAdjustmentStep ? { nativeAdjustmentStep } : {}), ...(workingInput ? { workingInput } : {}), ...(workingReview ? { workingReview } : {}), routingPolicyId: v.routingPolicyId, routing, maxModelCostMicros: v.maxModelCostMicros, ...(typeof v.maxModelCalls === 'number' ? { maxModelCalls: v.maxModelCalls } : {}), planAllowed: v.planAllowed, ...(v.planRequired === undefined ? {} : { planRequired: v.planRequired }), ...(v.planDifficultyAllowed === undefined ? {} : { planDifficultyAllowed: v.planDifficultyAllowed }), goal: v.goal, assets: assets as GeneralImageAssetInfo[], journal: entries as GeneralImageJournalEntry[], previews: previews as GeneralImagePreview[], feedback: v.feedback, previousProgram: v.previousProgram, shareEvidence: v.shareEvidence, remainingExperiments: v.remainingExperiments, remainingInspections: v.remainingInspections, ...(typeof v.remainingRegionOperations === 'number' ? { remainingRegionOperations: v.remainingRegionOperations } : {}), ...(typeof v.remainingMethodCreations === 'number' ? { remainingMethodCreations: v.remainingMethodCreations } : {}), ...(typeof v.remainingTaskMs === 'number' ? { remainingTaskMs: v.remainingTaskMs } : {}), ...(typeof v.cycleEstimateMs === 'number' ? { cycleEstimateMs: v.cycleEstimateMs } : {}), ...(typeof v.remainingModelCalls === 'number' ? { remainingModelCalls: v.remainingModelCalls } : {}), ...(modelCallCapacity ? { modelCallCapacity } : {}), ...(collectionBinding && collectionRaw ? { collectionBinding: { ...collectionBinding, candidatePixelDigest: collectionRaw.candidatePixelDigest as string } } : {}), observations: observations as GeneralImageObservation[], userDirections, imageServicesAllowed: v.imageServicesAllowed, ...(imageService ? { imageService } : {}), maxImageCostMicros: v.maxImageCostMicros, requirements: requestRequirements, step: v.step, browserMeasurement, ...(parsedBrowserGeometry ? { browserGeometry: parsedBrowserGeometry } : {}), ...(browserRegionMeasurement ? { browserRegionMeasurement } : {}), ...(admittedVerifiedFacts ? { verifiedFacts: admittedVerifiedFacts } : {}), ...(browserCompositionEvidence ? { browserCompositionEvidence } : {}), ...(regions.length ? { regions: regions as NonNullable<typeof regions[number]>[] } : {}), ...(capabilities.length ? { regionCapabilities: capabilities } : {}), ...(methods.length ? { methods: methods as NonNullable<typeof methods[number]>[] } : {}), ...(loadedMethod ? { loadedMethod } : {}), ...(methodLearning ? { methodLearning } : {}), ...(methodPreparedReference ? { methodPreparedReference } : {}), ...(methodSupportSet ? { methodSupportSet } : {}), ...(methodRegionPreparation ? { methodRegionPreparation } : {}) };
  if ((continuationReview || diagnosticCandidateSelection || batchWorkingReviews) && new TextEncoder().encode(JSON.stringify(result)).byteLength > GENERAL_IMAGE_MAX_WIRE_BYTES) return null;
  return result;
}
function parseOpenFindingBoxesForExperiment(value: unknown, width: number, height: number): readonly GeneralImageOpenFindingBox[] | null {
  const items = readDenseDataArray(value, GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS.findings);
  if (!items || items.length === 0) return null;
  const boxes = items.map(item => {
    const v = readExactDataRecord(item, { required: ['x', 'y', 'width', 'height', 'severity', 'category', 'origin'] });
    if (!v || !count(v.x) || !count(v.y) || !count(v.width) || !count(v.height) || v.width < 1 || v.height < 1 || v.x + v.width > width || v.y + v.height > height) return null;
    if (typeof v.severity !== 'string' || !(PRIOR_FINDING_SEVERITIES as readonly string[]).includes(v.severity)) return null;
    if (typeof v.category !== 'string' || !(GENERAL_IMAGE_QUALITY_CATEGORIES as readonly string[]).includes(v.category)) return null;
    if (typeof v.origin !== 'string' || !(GENERAL_IMAGE_QUALITY_ORIGINS as readonly string[]).includes(v.origin)) return null;
    return Object.freeze({ x: v.x, y: v.y, width: v.width, height: v.height, severity: v.severity as GeneralImageOpenFindingBox['severity'], category: v.category as GeneralImageOpenFindingBox['category'], origin: v.origin as GeneralImageOpenFindingBox['origin'] });
  });
  return boxes.every(box => box !== null) ? Object.freeze(boxes as GeneralImageOpenFindingBox[]) : null;
}
function parseVerifiedCleanBoxesForExperiment(value: unknown, width: number, height: number): readonly GeneralImageInspectionRect[] | null {
  const items = readDenseDataArray(value, GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS.findings);
  if (!items || items.length === 0) return null;
  const boxes = items.map(item => {
    const v = readExactDataRecord(item, { required: ['x', 'y', 'width', 'height'] });
    return v && count(v.x) && count(v.y) && count(v.width) && count(v.height) && v.width >= 1 && v.height >= 1 && v.x + v.width <= width && v.y + v.height <= height ? Object.freeze({ x: v.x, y: v.y, width: v.width, height: v.height }) : null;
  });
  return boxes.every(box => box !== null) ? Object.freeze(boxes as GeneralImageInspectionRect[]) : null;
}
export function parseGeneralImageExperimentRequest(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageExperimentRequest | null {
  return readExperimentRequest(value, preparedReferenceCapability, supportSetCapability, false);
}

function readExperimentRequest(value: unknown, preparedReferenceCapability: unknown, supportSetCapability: unknown, batch: boolean): GeneralImageExperimentRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'program', 'assets'], optional: ['targetRegionId', 'method', 'collectionBinding', 'localRepairInput', 'currentRegionInput', 'maskRegionIds', 'repairScope', 'openFindingBoxes', 'verifiedCleanBoxes'] });
  const assets = v ? parseGeneralImageAssets(v.assets) : null;
  const collectionBinding = v?.collectionBinding === undefined ? null : parseGeneralImageCollectionExecutionBinding(v.collectionBinding);
  const localRepairInput = v?.localRepairInput === undefined ? null : parseGeneralImageLocalRepairInput(v.localRepairInput);
  const currentRegionInput = v?.currentRegionInput === undefined ? null : parseGeneralImageCurrentRegionInput(v.currentRegionInput);
  if (v?.currentRegionInput !== undefined && (!currentRegionInput || !assets || v.localRepairInput !== undefined || v.method !== undefined || v.collectionBinding !== undefined || !id(v.targetRegionId) || !validCurrentRegionAssets(assets, currentRegionInput.pixels))) return null;
  if (v?.localRepairInput !== undefined) {
    if (!localRepairInput || !assets || v.method !== undefined || v.collectionBinding !== undefined || v.targetRegionId != null || assets.some(asset => asset.role === 'reference' || asset.id === 'REPAIR' || asset.id === GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID)) return null;
    const source = assets.find(asset => asset.role === 'source')!;
    const footprint = localRepairInput.footprint;
    const extraFootprint = footprint.kind === 'retained-mask' || (footprint.kind === 'finding-scoped' && footprint.base.kind === 'retained-mask') ? 1 : 0;
    const additional = 1 + (localRepairInput.parent.kind === 'registered-parent' ? 1 : 0) + extraFootprint;
    if (localRepairInput.pixels.width !== source.width || localRepairInput.pixels.height !== source.height || assets.reduce((sum, asset) => sum + asset.width * asset.height, 0) + source.width * source.height * additional > LIMIT.maxTotalPixels) return null;
  }
  if (v?.maskRegionIds !== undefined) {
    // Each region mask is one more source-sized raster in the sandbox, and its handle becomes an asset id there.
    const source = assets?.find(asset => asset.role === 'source');
    const footprint = localRepairInput?.footprint;
    const hasRetainedMask = footprint !== undefined && (footprint.kind === 'retained-mask' || (footprint.kind === 'finding-scoped' && footprint.base.kind === 'retained-mask'));
    const needsMaskAsset = footprint !== undefined && (footprint.kind === 'retained-mask' || footprint.kind === 'finding-scoped') && !(assets?.some(asset => asset.role === 'mask') ?? false);
    const repairExtraAssets = localRepairInput ? 1 + (localRepairInput.parent.kind === 'registered-parent' ? 1 : 0) + (needsMaskAsset ? 1 : 0) : 0;
    const repairExtraPixels = localRepairInput ? 1 + (localRepairInput.parent.kind === 'registered-parent' ? 1 : 0) + (hasRetainedMask ? 1 : 0) : 0;
    const batchTargetMask = batch && typeof v.targetRegionId === 'string' && !assets?.some(asset => asset.role === 'mask') ? 1 : 0;
    if (!maskRegionIds(v.maskRegionIds) || !assets || !source || !batch && v.targetRegionId !== undefined || v.currentRegionInput !== undefined || v.method !== undefined || v.collectionBinding !== undefined
      || v.maskRegionIds.some(region => assets.some(asset => asset.id === region) || localRepairInput !== null && (region === 'REPAIR' || region === GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID))
      || assets.length + repairExtraAssets + batchTargetMask + v.maskRegionIds.length > LIMIT.maxAssets
      || assets.reduce((sum, asset) => sum + asset.width * asset.height, 0) + source.width * source.height * (repairExtraPixels + batchTargetMask + v.maskRegionIds.length) > LIMIT.maxTotalPixels) return null;
  }
  if (v?.repairScope !== undefined && (!localRepairInput || (v.repairScope !== 'finding-boxes' && v.repairScope !== 'full-mask'))) return null;
  const expSource = assets?.find(asset => asset.role === 'source');
  const openFindingBoxes = v?.openFindingBoxes === undefined ? null : expSource ? parseOpenFindingBoxesForExperiment(v.openFindingBoxes, expSource.width, expSource.height) : null;
  if (v?.openFindingBoxes !== undefined && !openFindingBoxes) return null;
  const verifiedCleanBoxes = v?.verifiedCleanBoxes === undefined ? null : expSource ? parseVerifiedCleanBoxesForExperiment(v.verifiedCleanBoxes, expSource.width, expSource.height) : null;
  if (v?.verifiedCleanBoxes !== undefined && !verifiedCleanBoxes) return null;
  if (v?.collectionBinding !== undefined && !collectionBinding) return null;
  const method = v && v.method !== undefined ? parseGeneralImageMethodExecution(v.method, preparedReferenceCapability, supportSetCapability) : null;
  if (!v || v.version !== VERSION || !id(v.taskId) || !count(v.intentEpoch) || !text(v.program, LIMIT.maxProgramCharacters) || !assets || !(v.targetRegionId === undefined || v.targetRegionId === null || id(v.targetRegionId))) return null;
  if (method?.definition.schema === 'general-image-method-v5' && collectionBinding) return null;
  if (method?.preparation && (method.preparation.taskId !== v.taskId || method.preparation.intentEpoch !== v.intentEpoch)) return null;
  if (collectionBinding && !validCollectionAssets(assets, collectionBinding.referenceSetDigest !== undefined)) return null;
  if (collectionBinding?.referenceSetDigest !== undefined && (!method || (method.definition.schema !== 'general-image-method-v1' && method.definition.schema !== 'general-image-method-v4') || method.definition.artifact.kind !== 'python' || (method.definition.schema === 'general-image-method-v1' ? !!method.preparation || v.targetRegionId != null : !method.preparation || v.targetRegionId !== method.preparation.targetRegionId) || method.definition.referenceSlots.length < 1 || method.definition.referenceSlots.length > 4 || method.invocation.referenceBindings.length !== method.definition.referenceSlots.length || !method.definition.referenceSlots.every((slot, index) => method.invocation.referenceBindings[index]?.name === slot.name && method.invocation.referenceBindings[index]?.assetId === 'collection-reference'))) return null;
  if (method?.definition.schema === 'general-image-method-v4' && (assets.length < 2 || assets.length > 3 || assets.filter(asset => asset.role === 'reference').length !== 1 || assets.some(asset => asset.role !== 'source' && asset.role !== 'reference' && asset.role !== 'mask') || method.invocation.referenceBindings[0]?.assetId !== assets.find(asset => asset.role === 'reference')?.id)) return null;
  if (v.method !== undefined && (!method || method.definition.artifact.kind !== 'python' || method.definition.artifact.program !== v.program || !validateGeneralImageMethodInvocation(method.definition, method.invocation, assets) || (method.invocation.targetRegionId ?? null) !== (v.targetRegionId ?? null))) return null;
  return { version: VERSION, taskId: v.taskId, intentEpoch: v.intentEpoch, program: v.program, assets, ...(currentRegionInput ? { currentRegionInput } : {}), ...(localRepairInput ? { localRepairInput } : {}), ...(v.repairScope === 'finding-boxes' || v.repairScope === 'full-mask' ? { repairScope: v.repairScope as GeneralImageLocalRepairScope } : {}), ...(openFindingBoxes ? { openFindingBoxes } : {}), ...(verifiedCleanBoxes ? { verifiedCleanBoxes } : {}), ...(typeof v.targetRegionId === 'string' ? { targetRegionId: v.targetRegionId } : {}), ...(maskRegionIds(v.maskRegionIds) ? { maskRegionIds: Object.freeze([...v.maskRegionIds]) } : {}), ...(method ? { method } : {}), ...(collectionBinding ? { collectionBinding } : {}) };
}
function validCurrentRegionAssets(assets: readonly GeneralImageAsset[], pixels: GeneralImagePixels): boolean {
  const source = assets.find(asset => asset.role === 'source');
  return !!source && assets.every(asset => asset.id !== 'CURRENT' && (asset.role === 'source' || asset.role === 'mask')) && source.width === pixels.width && source.height === pixels.height && assets.reduce((sum, asset) => sum + asset.width * asset.height, 0) + pixels.width * pixels.height <= LIMIT.maxTotalPixels;
}
export function parseGeneralImageRegionRequest(value: unknown): import('./regionTypes').GeneralImageRegionRequest<GeneralImageAsset> | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'assets', 'operation'], optional: ['currentRegionInput'] });
  const assets = v ? parseGeneralImageAssets(v.assets) : null;
  const operation = v ? parseGeneralImageRegionOperation(v.operation) : null;
  const currentRegionInput = v?.currentRegionInput === undefined ? null : parseGeneralImageCurrentRegionInput(v.currentRegionInput);
  if (v?.currentRegionInput !== undefined && (!currentRegionInput || !assets || !operation || !validCurrentRegionAssets(assets, currentRegionInput.pixels) || operation.kind === 'segment' && operation.sourceAssetId !== 'CURRENT')) return null;
  if (operation?.kind === 'segment' && operation.sourceAssetId === 'CURRENT' && !currentRegionInput) return null;
  return v && v.version === VERSION && id(v.taskId) && typeof v.intentEpoch === 'number' && Number.isSafeInteger(v.intentEpoch) && v.intentEpoch >= 0 && assets && operation ? { version: VERSION, taskId: v.taskId, intentEpoch: v.intentEpoch, assets, operation, ...(currentRegionInput ? { currentRegionInput } : {}) } : null;
}
export function parseGeneralImageRegionResult(value: unknown): import('./regionTypes').GeneralImageRegionResult | null {
  const v = readExactDataRecord(value, { required: ['regions', 'outcome'], optional: ['evictedRegionIds'] });
  const regions = v ? readDenseDataArray(v.regions, 4)?.map(parseGeneralImageRegionResource) : null;
  const evicted = v?.evictedRegionIds === undefined ? undefined : readDenseDataArray(v.evictedRegionIds, 12);
  if (evicted !== undefined && (!evicted || evicted.length === 0 || evicted.some(id => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) || new Set(evicted).size !== evicted.length || regions?.some(region => region && evicted.includes(region.id)))) return null;
  const outcome = v ? readExactDataRecord(v.outcome, { required: ['kind', 'matchedCount', 'returnedCount', 'hasMore'] }) : null;
  if (!v || !regions || regions.some(region => region === null) || !outcome || !['alternatives', 'instances', 'derived'].includes(String(outcome.kind)) || !count(outcome.matchedCount, 4_194_304) || !count(outcome.returnedCount, 4) || typeof outcome.hasMore !== 'boolean' || outcome.returnedCount !== regions.length || outcome.matchedCount < outcome.returnedCount || outcome.hasMore !== (outcome.matchedCount > outcome.returnedCount)) return null;
  const result = regions as NonNullable<typeof regions[number]>[];
  const first = result[0];
  if (first && result.some(region => region.taskId !== first.taskId || region.sourceAssetId !== first.sourceAssetId || region.sourceSha256 !== first.sourceSha256 || region.width !== first.width || region.height !== first.height)) return null;
  if (outcome.kind === 'derived' && (outcome.matchedCount !== 1 || outcome.returnedCount !== 1 || outcome.hasMore || result[0]?.provenance !== 'derived')) return null;
  if (outcome.kind !== 'derived' && result.some(region => region.provenance !== 'model')) return null;
  return { regions: result, outcome: { kind: outcome.kind as 'alternatives' | 'instances' | 'derived', matchedCount: outcome.matchedCount, returnedCount: outcome.returnedCount, hasMore: outcome.hasMore }, ...(evicted ? { evictedRegionIds: Object.freeze(evicted as string[]) } : {}) };
}
export function parseGeneralImageRegionChainRequest(value: unknown): GeneralImageRegionChainRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'assets'] });
  const assets = v ? parseGeneralImageAssets(v.assets) : null;
  return v && v.version === VERSION && id(v.taskId) && count(v.intentEpoch) && assets && !assets.some(asset => asset.role === 'reference')
    ? { version: VERSION, taskId: v.taskId, intentEpoch: v.intentEpoch, assets } : null;
}

export function parseGeneralImageRegionChainResult(value: unknown): GeneralImageRegionChainResult | null {
  const v = readExactDataRecord(value, { required: ['attemptedSteps', 'regions', 'evictedRegionIds', 'targetRegionId', 'feedback'] });
  const regions = v ? readDenseDataArray(v.regions, GENERAL_IMAGE_REGION_CHAIN_MAX_STEPS)?.map(parseGeneralImageRegionResource) : null;
  const evicted = v ? readDenseDataArray(v.evictedRegionIds, GENERAL_IMAGE_REGION_LIMITS.maxRegions + GENERAL_IMAGE_REGION_CHAIN_MAX_STEPS * 4) : null;
  if (!v || !regions || !regions.every((region): region is NonNullable<typeof region> => region !== null) || !evicted?.every(id)
    || !count(v.attemptedSteps, GENERAL_IMAGE_REGION_CHAIN_MAX_STEPS) || regions.length > v.attemptedSteps || !text(v.feedback)
    || new Set(regions.map(region => region.id)).size !== regions.length || regions.some(region => evicted.includes(region.id))
    || !(v.targetRegionId === null || id(v.targetRegionId) && regions.some(region => region.id === v.targetRegionId))) return null;
  return { attemptedSteps: v.attemptedSteps, regions, evictedRegionIds: evicted, targetRegionId: v.targetRegionId, feedback: v.feedback };
}
function numericMeasurements(value: unknown): Readonly<Record<string, number>> | null {
  if (!isExactDataRecord(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > 32 || entries.some(([key, val]) => !/^[a-zA-Z0-9 _-]{1,80}$/.test(key) || typeof val !== 'number' || !Number.isFinite(val) || Math.abs(val) > 1e12)) return null;
  return Object.fromEntries(entries) as Record<string, number>;
}
export function parseGeneralImageProgramReport(value: unknown): GeneralImageProgramReport | null {
  const v = readExactDataRecord(value, { required: ['summary', 'measurements'] });
  const measurements = v ? numericMeasurements(v.measurements) : null;
  return v && text(v.summary) && measurements ? { summary: v.summary, measurements } : null;
}
export function parseGeneralImageExperimentDiagnostic(value: unknown): GeneralImageExperimentDiagnostic | null {
  const v = readExactDataRecord(value, { required: ['stage', 'code', 'exceptionClass', 'programLine'] });
  const programLine = v?.programLine;
  if (!v || !['compile', 'execute', 'result', 'runtime'].includes(String(v.stage)) || !['syntax-error', 'import-unavailable', 'program-error', 'invalid-result', 'deadline', 'resource-limit', 'runtime-unavailable', 'post-edit-unmix-requires-plates'].includes(String(v.code)) || !['SyntaxError', 'ImportError', 'ModuleNotFoundError', 'NameError', 'TypeError', 'ValueError', 'IndexError', 'KeyError', 'MemoryError', 'OverflowError', 'other', null].includes(v.exceptionClass as null) || !(programLine === null || (typeof programLine === 'number' && Number.isSafeInteger(programLine) && programLine > 0 && programLine <= LIMIT.maxProgramCharacters))) return null;
  return { stage: v.stage as GeneralImageExperimentDiagnostic['stage'], code: v.code as GeneralImageExperimentDiagnostic['code'], exceptionClass: v.exceptionClass as GeneralImageExperimentDiagnostic['exceptionClass'], programLine };
}
function observation(value: unknown): GeneralImageObservation | null {
  const v = readExactDataRecord(value, { required: ['sequence'], optional: ['candidateId', 'report', 'diagnostic'] });
  if (!v || !count(v.sequence, LIMIT.maxHistory) || (v.report === undefined) === (v.diagnostic === undefined) || (v.candidateId !== undefined && !id(v.candidateId))) return null;
  const candidateField = typeof v.candidateId === 'string' ? { candidateId: v.candidateId } : {};
  const report = v.report === undefined ? null : parseGeneralImageProgramReport(v.report);
  const diagnostic = v.diagnostic === undefined ? null : parseGeneralImageExperimentDiagnostic(v.diagnostic);
  return report ? { sequence: v.sequence, ...candidateField, report } : diagnostic ? { sequence: v.sequence, ...candidateField, diagnostic } : null;
}
export function parseGeneralImageExperimentOutcome(value: unknown): GeneralImageExperimentOutcome | null {
  if (!isExactDataRecord(value)) return null;
  if (value.kind === 'candidate') {
    const v = readExactDataRecord(value, { required: ['kind', 'pixels', 'report'], optional: ['workingOutput', 'frame'] });
    const pixels = v ? parseGeneralImagePixels(v.pixels) : null; const report = v ? parseGeneralImageProgramReport(v.report) : null;
    const workingOutput = v?.workingOutput === undefined ? null : parseGeneralImageWorkingOutputProof(v.workingOutput);
    if (v?.workingOutput !== undefined && (!workingOutput || workingOutput.kind !== 'python' || workingOutput.width !== pixels?.width || workingOutput.height !== pixels?.height)) return null;
    const frame = v?.frame === undefined ? null : parseGeneralImageFrameTransform(v.frame);
    if (v?.frame !== undefined && (!frame || !pixels || workingOutput || !sameFrameSize(frame.output, pixels))) return null;
    return pixels && report ? { kind: 'candidate', pixels, report, ...(frame ? { frame } : {}), ...(workingOutput ? { workingOutput } : {}) } : null;
  }
  if (value.kind === 'observation') {
    const v = readExactDataRecord(value, { required: ['kind', 'report'] }); const report = v ? parseGeneralImageProgramReport(v.report) : null;
    return report ? { kind: 'observation', report } : null;
  }
  if (value.kind === 'refused') {
    const v = readExactDataRecord(value, { required: ['kind', 'diagnostic'] }); const diagnostic = v ? parseGeneralImageExperimentDiagnostic(v.diagnostic) : null;
    return diagnostic ? { kind: 'refused', diagnostic } : null;
  }
  return null;
}
export function maxGeneralImageBatchPlans(width: number, height: number): 2 | 3 {
  const rasterBytes = Math.ceil(width * height * 4 / 3) * 4;
  // Leave room for reports and proofs even when a client uses the JSON raster transport.
  return width * height * 3 <= LIMIT.maxTotalPixels && rasterBytes * 3 + 64 * 1024 <= GENERAL_IMAGE_MAX_WIRE_BYTES ? 3 : 2;
}

/** Shared source and permission rasters travel once, including on clients without binary transport. */
export function packGeneralImageExperimentBatchRequest(batch: import('./types').GeneralImageExperimentBatchRequest): unknown {
  const sameAsset = (left: GeneralImageAsset, right: GeneralImageAsset) => left.id === right.id && left.name === right.name
    && left.role === right.role && left.width === right.width && left.height === right.height && left.rgbaBase64 === right.rgbaBase64;
  const shared = batch.experiments[0]!.assets.filter(asset => asset.role !== 'reference');
  const previous = batch.experiments.flatMap(entry => entry.assets).find(asset => asset.role === 'reference');
  if (!batch.experiments.every(entry => {
    const base = entry.assets.filter(asset => asset.role !== 'reference');
    return base.length === shared.length && base.every((asset, index) => sameAsset(asset, shared[index]!))
      && entry.assets.every(asset => asset.role !== 'reference' || previous && sameAsset(asset, previous));
  })) return batch;
  return {
    ...batch,
    sharedAssets: previous ? [...shared, previous] : shared,
    experiments: batch.experiments.map(({ assets, ...entry }) => ({
      ...entry,
      usePreviousCandidate: assets.some(asset => asset.role === 'reference'),
    })),
  };
}

export function parseGeneralImageExperimentBatchRequest(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): import('./types').GeneralImageExperimentBatchRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'experiments'], optional: ['sharedAssets'] });
  if (!v || v.version !== VERSION || !id(v.taskId) || !count(v.intentEpoch)) return null;
  const raw = readDenseDataArray(v.experiments, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxConcurrentOnDevice);
  if (!raw || raw.length < GENERAL_IMAGE_MULTI_PLAN_LIMITS.minPlans) return null;
  const shared = v.sharedAssets === undefined ? null : parseGeneralImageAssets(v.sharedAssets);
  if (v.sharedAssets !== undefined && !shared) return null;
  const experiments = raw.map(entry => {
    if (!shared) return readExperimentRequest(entry, preparedReferenceCapability, supportSetCapability, true);
    if (!isExactDataRecord(entry) || 'assets' in entry || typeof entry.usePreviousCandidate !== 'boolean') return null;
    const { usePreviousCandidate, ...fields } = entry;
    if (usePreviousCandidate && !shared.some(asset => asset.role === 'reference')) return null;
    return readExperimentRequest({
      ...fields,
      assets: usePreviousCandidate ? shared : shared.filter(asset => asset.role !== 'reference'),
    }, preparedReferenceCapability, supportSetCapability, true);
  });
  if (experiments.some(exp => !exp || exp.taskId !== v.taskId || exp.intentEpoch !== v.intentEpoch
    || exp.method !== undefined || exp.collectionBinding !== undefined || exp.currentRegionInput !== undefined
    || exp.localRepairInput !== undefined
    || exp.targetRegionId === undefined && !exp.assets.some(asset => asset.role === 'mask')
    || exp.assets.some(asset => asset.role === 'reference' && asset.id !== 'previous-candidate'))) return null;
  return Object.freeze({
    version: VERSION,
    taskId: v.taskId,
    intentEpoch: v.intentEpoch,
    experiments: Object.freeze(experiments as GeneralImageExperimentRequest[]),
  });
}
export function parseGeneralImageExperimentBatchResult(value: unknown, sourcePixelCount?: number): import('./types').GeneralImageExperimentBatchResult | null {
  const v = readExactDataRecord(value, { required: ['outcomes', 'subjectExclusions'] });
  const raw = v ? readDenseDataArray(v.outcomes, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxConcurrentOnDevice) : null;
  if (!raw || raw.length === 0) return null;
  const outcomes = raw.map(parseGeneralImageExperimentOutcome);
  if (outcomes.some(item => item === null)) return null;
  const exclusions = v?.subjectExclusions;
  if (exclusions !== null && (typeof exclusions !== 'string' || sourcePixelCount === undefined || !decodeBatchSubjectExclusions(exclusions, sourcePixelCount))) return null;
  return Object.freeze({
    outcomes: Object.freeze(outcomes as GeneralImageExperimentOutcome[]),
    subjectExclusions: exclusions,
  });
}
export function parseGeneralImageExperimentResult(value: unknown): GeneralImageExperimentResult | null {
  const v = readExactDataRecord(value, { required: ['pixels', 'summary', 'measurements'] });
  const report = v ? parseGeneralImageProgramReport({ summary: v.summary, measurements: v.measurements }) : null;
  const pixels = v ? parseGeneralImagePixels(v.pixels) : null;
  return pixels && report ? { pixels, ...report } : null;
}
export function parseGeneralImageServiceRequest(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageServiceRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'prompt', 'source', 'mask', 'maxCostMicros'], optional: ['reference', 'approvedReference', 'approvedReferences', 'approvedReferenceDigests', 'maskOrigin', 'targetRegionId', 'targetRects', 'editScope', 'imageService', 'method', 'collectionBinding', 'workingInput', 'repairInput', 'singlePaneCrop'] });
  if (!v || v.version !== VERSION || !id(v.taskId) || !count(v.intentEpoch) || !text(v.prompt) || !count(v.maxCostMicros, 100_000_000) || v.maxCostMicros === 0) return null;
  const maskOrigin = v.maskOrigin === undefined ? undefined : parseGeneralImageAreaOrigin(v.maskOrigin);
  if (v.maskOrigin !== undefined && !maskOrigin) return null;
  const editScope = v.editScope === undefined ? undefined : parseGeneralImageEditScope(v.editScope);
  if (v.editScope !== undefined && !editScope) return null;
  const source = parseGeneralImageAsset(v.source); const mask = v.mask === null ? null : parseGeneralImageAsset(v.mask);
  const imageService = v.imageService === undefined ? null : parseGeneralImageImageServiceDescriptor(v.imageService);
  const reference = v.reference === undefined ? null : parseGeneralImageOriginalReferenceSelection(v.reference);
  if (v.reference !== undefined && (!reference || !imageService || v.workingInput === undefined && v.repairInput === undefined || v.method !== undefined || v.collectionBinding !== undefined || v.targetRegionId != null)) return null;
  if (v.approvedReference !== undefined && v.approvedReferences !== undefined) return null;
  const approvedReference = v.approvedReference === undefined ? null : parseGeneralImageApprovedReference(v.approvedReference);
  if (v.approvedReference !== undefined && (!approvedReference || v.reference !== undefined || v.method !== undefined || v.collectionBinding !== undefined || v.workingInput !== undefined || v.repairInput !== undefined)) return null;
  const approvedReferences = v.approvedReferences === undefined ? null : parseGeneralImageApprovedReferences(v.approvedReferences);
  if (v.approvedReferences !== undefined && (!approvedReferences || v.reference !== undefined || v.method !== undefined || v.collectionBinding !== undefined || v.workingInput !== undefined || v.repairInput !== undefined)) return null;
  const admittedApprovedReferences = approvedReferences ?? (approvedReference ? [approvedReference] : []);
  const approvedReferenceDigests = v.approvedReferenceDigests === undefined ? null : parseGeneralImageApprovedReferenceDigests(v.approvedReferenceDigests, admittedApprovedReferences);
  if (v.approvedReferenceDigests !== undefined && !approvedReferenceDigests) return null;
  const collectionBinding = v?.collectionBinding === undefined ? null : parseGeneralImageCollectionExecutionBinding(v.collectionBinding);
  if (v?.collectionBinding !== undefined && !collectionBinding) return null;
  const repairInput = v.repairInput === undefined ? null : parseGeneralImageRepairServiceInput(v.repairInput);
  if (v.repairInput !== undefined && (!repairInput || !imageService || v.workingInput !== undefined || v.method !== undefined || v.collectionBinding !== undefined || v.targetRegionId != null)) return null;
  const workingInput = v.workingInput === undefined ? null : parseGeneralImageWorkingServiceInput(v.workingInput);
  if (v.workingInput !== undefined && (!workingInput || !imageService || v.method !== undefined || v.collectionBinding !== undefined || v.targetRegionId != null)) return null;
  const method = v.method === undefined ? null : parseGeneralImageMethodExecution(v.method, preparedReferenceCapability, supportSetCapability);
  if (v.imageService !== undefined && !imageService || v.method !== undefined && (!method || !imageService)) return null;
  if (!source || source.role !== 'source' || (v.mask !== null && (!mask || mask.role !== 'mask' || mask.width !== source.width || mask.height !== source.height))) return null;
  if (workingInput && (workingInput.pixels.width !== source.width || workingInput.pixels.height !== source.height || source.width * source.height + (mask ? mask.width * mask.height : 0) + workingInput.pixels.width * workingInput.pixels.height > LIMIT.maxTotalPixels)) return null;
  if (repairInput) {
    const retained = repairInput.footprint.kind === 'retained-mask' ? repairInput.footprint.pixels : null;
    if (repairInput.pixels.width !== source.width || repairInput.pixels.height !== source.height || source.width * source.height * (1 + (mask ? 1 : 0) + 1 + (retained ? 1 : 0)) > LIMIT.maxTotalPixels) return null;
    if (retained && mask) {
      const footprintBytes = decodeGeneralImagePixels(retained); const permissionBytes = decodeGeneralImagePixels(mask);
      if (!footprintBytes || !permissionBytes) { footprintBytes?.fill(0); permissionBytes?.fill(0); return null; }
      let subset = true; for (let i = 3; i < footprintBytes.length; i += 4) if (footprintBytes[i] > permissionBytes[i]) { subset = false; break; }
      footprintBytes.fill(0); permissionBytes.fill(0); if (!subset) return null;
    }
  }
  if (!(v.targetRegionId === undefined || v.targetRegionId === null || id(v.targetRegionId))) return null;
  if (v.singlePaneCrop !== undefined && (v.singlePaneCrop !== true || reference || method || collectionBinding || workingInput || repairInput)) return null;
  const rects = v.targetRects === undefined ? null : targetRects(v.targetRects, source.width, source.height);
  if (v.targetRects !== undefined && !rects) return null;
  if (method?.definition.schema === 'general-image-method-v5' && collectionBinding) return null;
  if (method?.preparation && (method.preparation.taskId !== v.taskId || method.preparation.intentEpoch !== v.intentEpoch)) return null;
  if (collectionBinding?.referenceSetDigest !== undefined) return null;
  if (collectionBinding && (source.id !== 'source' || source.name !== 'Source' || mask !== null)) return null;
  if (method && (method.definition.artifact.kind !== 'image-service' || renderGeneralImageMethodPrompt(method.definition, method.invocation) !== v.prompt || (method.invocation.targetRegionId ?? null) !== (v.targetRegionId ?? null))) return null;
  return { version: VERSION, ...(v.singlePaneCrop === true ? { singlePaneCrop: true as const } : {}), ...(reference ? { reference } : {}), ...(approvedReference ? { approvedReference } : {}), ...(approvedReferences ? { approvedReferences } : {}), ...(approvedReferenceDigests ? { approvedReferenceDigests } : {}), taskId: v.taskId, intentEpoch: v.intentEpoch, prompt: v.prompt, source, mask, ...(maskOrigin ? { maskOrigin } : {}), maxCostMicros: v.maxCostMicros, ...(repairInput ? { repairInput } : {}), ...(workingInput ? { workingInput } : {}), ...(imageService ? { imageService } : {}), ...(method ? { method } : {}), ...(collectionBinding ? { collectionBinding } : {}), ...(typeof v.targetRegionId === 'string' ? { targetRegionId: v.targetRegionId } : {}), ...(rects ? { targetRects: rects } : {}), ...(editScope ? { editScope } : {}) };
}
export function parseGeneralImageServiceResult(value: unknown): GeneralImageServiceResult | null {
  const v = readExactDataRecord(value, { required: ['pixels', 'summary', 'measurements', 'chargedMicros', 'costStatus'], optional: ['method', 'workingOutput', 'usage', 'reservedMicros', 'usageStatus', 'pricingBasis', 'localCritic', 'pixelLock'] });
  if (!v) return null;
  const localCritic = v.localCritic === undefined ? null : parseGeneralImageLocalCriticReport(v.localCritic);
  if (v.localCritic !== undefined && !localCritic) return null;
  const pixelLock = v.pixelLock === undefined ? null : parseGeneralImagePixelLockSummary(v.pixelLock);
  if (v.pixelLock !== undefined && !pixelLock) return null;
  const receipt = parseGeneralImageImageReceipt({ chargedMicros: v.chargedMicros, costStatus: v.costStatus, ...(v.usage === undefined ? {} : { usage: v.usage }), ...(v.reservedMicros === undefined ? {} : { reservedMicros: v.reservedMicros }), ...(v.usageStatus === undefined ? {} : { usageStatus: v.usageStatus }), ...(v.pricingBasis === undefined ? {} : { pricingBasis: v.pricingBasis }) });
  if (!receipt) return null;
  const result = parseGeneralImageExperimentResult({ pixels: v.pixels, summary: v.summary, measurements: v.measurements });
  if (pixelLock && result && (pixelLock.width !== result.pixels.width || pixelLock.height !== result.pixels.height)) return null;
  const method = v.method === undefined ? null : readExactDataRecord(v.method, { required: ['contentDigest', 'invocationDigest', 'serviceContextDigest'] });
  const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  if (!result || (v.method !== undefined && (!method || !hash(method.contentDigest) || !hash(method.invocationDigest) || !hash(method.serviceContextDigest)))) return null;
  const workingOutput = v.workingOutput === undefined ? null : parseGeneralImageWorkingOutputProof(v.workingOutput);
  if (v.workingOutput !== undefined && (!workingOutput || method || workingOutput.kind !== 'image-service' || workingOutput.width !== result.pixels.width || workingOutput.height !== result.pixels.height)) return null;
  return { ...result, ...receipt, ...(localCritic ? { localCritic } : {}), ...(pixelLock ? { pixelLock } : {}), ...(workingOutput ? { workingOutput } : {}), ...(method ? { method: { contentDigest: method.contentDigest as string, invocationDigest: method.invocationDigest as string, serviceContextDigest: method.serviceContextDigest as string } } : {}) };
}
export type GeneralImageServiceStreamEvent =
  | Readonly<{ kind: 'partial'; partial: GeneralImagePartialPreview }>
  | Readonly<{ kind: 'result'; result: unknown }>
  | Readonly<{ kind: 'error'; status: number; body: unknown }>;
export function parseGeneralImagePartialPreview(value: unknown, expected?: Readonly<{ width: number; height: number }>): GeneralImagePartialPreview | null {
  const v = readExactDataRecord(value, { required: ['index', 'total', 'pixels'] });
  if (!v || !count(v.index, GENERAL_IMAGE_MAX_PARTIAL_PREVIEWS - 1) || !count(v.total, GENERAL_IMAGE_MAX_PARTIAL_PREVIEWS) || v.total < 1 || v.index >= v.total) return null;
  const pixels = parseGeneralImagePixels(v.pixels);
  if (!pixels || (expected && (pixels.width !== expected.width || pixels.height !== expected.height))) return null;
  return Object.freeze({ index: v.index, total: v.total, pixels });
}
export function parseGeneralImageServiceStreamEvent(value: unknown, expected?: Readonly<{ width: number; height: number }>): GeneralImageServiceStreamEvent | null {
  if (!isExactDataRecord(value)) return null;
  if (value.kind === 'partial') {
    const v = readExactDataRecord(value, { required: ['kind', 'index', 'total', 'pixels'] });
    const partial = v ? parseGeneralImagePartialPreview({ index: v.index, total: v.total, pixels: v.pixels }, expected) : null;
    return partial ? { kind: 'partial', partial } : null;
  }
  if (value.kind === 'result') {
    const v = readExactDataRecord(value, { required: ['kind', 'result'] });
    return v ? { kind: 'result', result: v.result } : null;
  }
  if (value.kind === 'error') {
    const v = readExactDataRecord(value, { required: ['kind', 'status', 'body'] });
    return v && count(v.status, 599) && v.status >= 400 ? { kind: 'error', status: v.status, body: v.body } : null;
  }
  return null;
}
export function parseGeneralImageWorkerStatus(value: unknown): GeneralImageWorkerStatus | null {
  const v = readExactDataRecord(value, { required: ['version', 'workerId', 'runtime', 'provider', 'model', 'providerReady', 'modelRouting', 'imageService'], optional: ['imageProviderRefusal', 'imageVariants', 'modelCallCapacity', 'originalReference', 'diagnosticCandidate', 'diagnosticRaster', 'continuationReview', 'regionCapabilities', 'methodRegionPreparation', 'collection', 'collectionRepair', 'collectionSelection', 'collectionReference', 'collectionExecution', 'methodPreparedReference', 'workingInput', 'methodSupportSet', 'generativeReview', 'nativeAdjustmentStep', 'repairInput', 'localRepairInput', 'currentRegionInput', 'qualityEvidence', 'localCritic'] });
  if (!v || v.version !== VERSION || !id(v.workerId) || (v.runtime !== 'ready' && v.runtime !== 'unavailable') || !text(v.provider, 100) || !text(v.model, 100) || typeof v.providerReady !== 'boolean') return null;
  const modelCallCapacity = v.modelCallCapacity === undefined ? null : parseGeneralImageModelCallCapacityCapability(v.modelCallCapacity);
  if (Object.hasOwn(v, 'modelCallCapacity') && !modelCallCapacity) return null;
  const imageVariants = v.imageVariants === undefined ? null : parseGeneralImageImageVariantsCapability(v.imageVariants);
  if (Object.hasOwn(v, 'imageVariants') && !imageVariants) return null;
  const originalReference = v.originalReference === undefined ? null : parseGeneralImageOriginalReferenceCapability(v.originalReference);
  if (v.originalReference !== undefined && !originalReference) return null;
  const diagnosticCandidate = v.diagnosticCandidate === undefined ? null : parseGeneralImageDiagnosticCandidateCapability(v.diagnosticCandidate);
  if (v.diagnosticCandidate !== undefined && !diagnosticCandidate) return null;
  const diagnosticRaster = v.diagnosticRaster === undefined ? null : parseGeneralImageDiagnosticRasterCapability(v.diagnosticRaster);
  if (v.diagnosticRaster !== undefined && !diagnosticRaster) return null;
  const continuationReview = v.continuationReview === undefined ? null : parseGeneralImageContinuationReviewCapability(v.continuationReview);
  if (v.continuationReview !== undefined && !continuationReview) return null;
  const qualityEvidence = v.qualityEvidence === undefined ? null : parseGeneralImageQualityEvidenceCapability(v.qualityEvidence);
  if (v.qualityEvidence !== undefined && !qualityEvidence) return null;
  const localCritic = v.localCritic === undefined ? null : parseGeneralImageLocalCriticCapability(v.localCritic);
  if (v.localCritic !== undefined && !localCritic) return null;
  const repairInput = v.repairInput === undefined ? null : parseGeneralImageRepairInputCapability(v.repairInput);
  const localRepairInput = v.localRepairInput === undefined ? null : parseGeneralImageLocalRepairInputCapability(v.localRepairInput);
  const currentRegionInput = v.currentRegionInput === undefined ? null : parseGeneralImageCurrentRegionInputCapability(v.currentRegionInput);
  if (v.currentRegionInput !== undefined && !currentRegionInput) return null;
  if (v.localRepairInput !== undefined && !localRepairInput) return null;
  if (v.repairInput !== undefined && !repairInput) return null;
  const nativeAdjustmentStep = v.nativeAdjustmentStep === undefined ? null : parseGeneralImageNativeAdjustmentStepCapability(v.nativeAdjustmentStep);
  if (v.nativeAdjustmentStep !== undefined && !nativeAdjustmentStep) return null;
  const generativeReview = v.generativeReview === undefined ? null : parseGeneralImageGenerativeReviewCapability(v.generativeReview);
  if (v.generativeReview !== undefined && !generativeReview) return null;
  const workingInput = v.workingInput === undefined ? null : parseGeneralImageWorkingInputCapability(v.workingInput);
  if (v.workingInput !== undefined && !workingInput) return null;
  const modelRouting = parseGeneralImageModelRoutingPolicy(v.modelRouting);
  if (!modelRouting || v.provider !== modelRouting.plannerProvider || v.model !== modelRouting.routine.model) return null;
  const imageService = v.imageService === null ? null : parseGeneralImageImageServiceDescriptor(v.imageService);
  if (v.imageService !== null && imageService === null) return null;
  const imageProviderRefusal = v.imageProviderRefusal === undefined ? null : parseGeneralImageProviderRefusal(v.imageProviderRefusal);
  if (Object.hasOwn(v, 'imageProviderRefusal') && (!imageProviderRefusal || imageProviderRefusal.provider === imageService?.provider)) return null;
  const methodSupportSet = v.methodSupportSet === undefined ? null : parseGeneralImageMethodSupportSetCapability(v.methodSupportSet);
  if (v.methodSupportSet !== undefined && !methodSupportSet) return null;
  const methodPreparedReference = v.methodPreparedReference === undefined ? null : parseGeneralImageMethodPreparedReferenceCapability(v.methodPreparedReference);
  if (v.methodPreparedReference !== undefined && !methodPreparedReference) return null;
  const methodRegionPreparation = v.methodRegionPreparation === undefined ? null : parseGeneralImageMethodRegionPreparationCapability(v.methodRegionPreparation);
  if (v.methodRegionPreparation !== undefined && !methodRegionPreparation) return null;
  const collection = v.collection === undefined ? null : parseGeneralImageCollectionCapability(v.collection);
  if (v.collection !== undefined && !collection) return null;
  const collectionRepair = v.collectionRepair === undefined ? null : parseGeneralImageCollectionRepairCapability(v.collectionRepair);
  if (v.collectionRepair !== undefined && !collectionRepair) return null;
  const collectionExecution = v.collectionExecution === undefined ? null : parseGeneralImageCollectionExecutionCapability(v.collectionExecution);
  if (v.collectionExecution !== undefined && !collectionExecution) return null;
  const collectionReference = v.collectionReference === undefined ? null : parseGeneralImageCollectionReferenceCapability(v.collectionReference);
  if (v.collectionReference !== undefined && !collectionReference) return null;
  const collectionSelection = v.collectionSelection === undefined ? null : parseGeneralImageCollectionSelectionCapability(v.collectionSelection);
  if (v.collectionSelection !== undefined && !collectionSelection) return null;
  const rawCapabilities = v.regionCapabilities === undefined ? [] : readDenseDataArray(v.regionCapabilities, 4);
  if (!rawCapabilities) return null;
  const regionCapabilities = rawCapabilities.map((raw) => {
    const capability = readExactDataRecord(raw, { required: ['modelId', 'checkpointSha256', 'scoreModes'] }); const modes = capability ? readDenseDataArray(capability.scoreModes, 2) : null;
    const scoreModes = modes?.map(mode => { const value = readExactDataRecord(mode, { required: ['promptKind', 'scoreKind'] }); return value && (value.promptKind === 'geometric' || value.promptKind === 'text') && (value.scoreKind === 'predicted-iou' || value.scoreKind === 'detector-confidence') ? { promptKind: value.promptKind as 'geometric' | 'text', scoreKind: value.scoreKind as 'predicted-iou' | 'detector-confidence' } : null; });
    return capability && typeof capability.modelId === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(capability.modelId) && typeof capability.checkpointSha256 === 'string' && /^[a-f0-9]{64}$/.test(capability.checkpointSha256) && scoreModes && scoreModes.length > 0 && scoreModes.every(mode => mode !== null) && new Set(scoreModes.map(mode => mode?.promptKind)).size === scoreModes.length ? { modelId: capability.modelId, checkpointSha256: capability.checkpointSha256, scoreModes: scoreModes as NonNullable<typeof scoreModes[number]>[] } : null;
  });
  if (regionCapabilities.some(capability => capability === null) || new Set(regionCapabilities.map(capability => capability?.modelId)).size !== regionCapabilities.length) return null;
  if (originalReference && (!imageService || originalReference.executionRevision !== imageService.executionRevision)) return null;
  return { version: VERSION, ...(imageProviderRefusal ? { imageProviderRefusal } : {}), ...(localCritic ? { localCritic } : {}), ...(imageVariants ? { imageVariants } : {}), ...(modelCallCapacity ? { modelCallCapacity } : {}), ...(originalReference ? { originalReference } : {}), ...(diagnosticCandidate ? { diagnosticCandidate } : {}), ...(diagnosticRaster ? { diagnosticRaster } : {}), ...(currentRegionInput ? { currentRegionInput } : {}), ...(localRepairInput ? { localRepairInput } : {}), ...(qualityEvidence ? { qualityEvidence } : {}), ...(repairInput ? { repairInput } : {}), ...(nativeAdjustmentStep ? { nativeAdjustmentStep } : {}), ...(generativeReview ? { generativeReview } : {}), ...(workingInput ? { workingInput } : {}), workerId: v.workerId, ...(continuationReview ? { continuationReview } : {}), runtime: v.runtime, provider: v.provider, model: v.model, providerReady: v.providerReady, modelRouting, imageService, ...(collectionExecution ? { collectionExecution } : {}), ...(collectionReference ? { collectionReference } : {}), ...(collectionSelection ? { collectionSelection } : {}), ...(collectionRepair ? { collectionRepair } : {}), ...(collection ? { collection } : {}), ...(methodPreparedReference ? { methodPreparedReference } : {}), ...(methodSupportSet ? { methodSupportSet } : {}), ...(methodRegionPreparation ? { methodRegionPreparation } : {}), ...(regionCapabilities.length ? { regionCapabilities: regionCapabilities as NonNullable<typeof regionCapabilities[number]>[] } : {}) };
}

export function parseGeneralImageModelTurnResult(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): import('./types').GeneralImageModelTurnResult | null {
  const v = readExactDataRecord(value, { required: ['proposal', 'receipt'], optional: ['workingAcceptedReview', 'workingRepairReview', 'batchWorkingAcceptedReviews', 'batchWorkingRepairReviews'] });
  const proposal = v ? parseGeneralImageProposal(v.proposal, preparedReferenceCapability, supportSetCapability) : null;
  const receipt = v ? parseGeneralImageModelReceipt(v.receipt) : null;
  const workingAcceptedReview = v?.workingAcceptedReview === undefined ? null : parseGeneralImageWorkingAcceptedReview(v.workingAcceptedReview);
  const workingRepairReview = v?.workingRepairReview === undefined ? null : parseGeneralImageRepairReviewReceipt(v.workingRepairReview);
  if (v?.workingRepairReview !== undefined && (!workingRepairReview || v.workingAcceptedReview !== undefined || !receipt || proposal?.kind !== 'critique' || proposal.verdict !== 'revise' || workingRepairReview.route !== receipt.route || workingRepairReview.taskId !== receipt.taskId || workingRepairReview.intentEpoch !== receipt.intentEpoch || workingRepairReview.routingPolicyId !== receipt.policyId || workingRepairReview.model !== receipt.model || workingRepairReview.summary !== proposal.summary || JSON.stringify(workingRepairReview.issues) !== JSON.stringify(proposal.issues) || JSON.stringify(workingRepairReview.metRequirementIds) !== JSON.stringify(proposal.metRequirementIds ?? []) || JSON.stringify(workingRepairReview.unmetRequirementIds) !== JSON.stringify(proposal.unmetRequirementIds ?? []))) return null;
  if (v?.workingAcceptedReview !== undefined && (!workingAcceptedReview || !receipt || proposal?.kind !== 'critique' || proposal.verdict !== 'accept' || (receipt.route !== 'critic' && receipt.route !== 'expert-critic') || workingAcceptedReview.taskId !== receipt.taskId || workingAcceptedReview.intentEpoch !== receipt.intentEpoch || workingAcceptedReview.routingPolicyId !== receipt.policyId || workingAcceptedReview.model !== receipt.model || JSON.stringify(workingAcceptedReview.metRequirementIds) !== JSON.stringify(proposal.metRequirementIds ?? []) || JSON.stringify(workingAcceptedReview.unmetRequirementIds) !== JSON.stringify(proposal.unmetRequirementIds ?? []))) return null;
  const rawBatchAccepted = v?.batchWorkingAcceptedReviews === undefined ? null : readDenseDataArray(v.batchWorkingAcceptedReviews, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxPlans);
  const batchWorkingAcceptedReviews = rawBatchAccepted ? rawBatchAccepted.map(parseGeneralImageWorkingAcceptedReview) : null;
  if (v?.batchWorkingAcceptedReviews !== undefined) {
    if (!batchWorkingAcceptedReviews || batchWorkingAcceptedReviews.length === 0 || batchWorkingAcceptedReviews.some(item => item === null) || v.workingAcceptedReview !== undefined || v.workingRepairReview !== undefined || !receipt || proposal?.kind !== 'batch-critique' || (receipt.route !== 'critic' && receipt.route !== 'expert-critic')) return null;
    const seenOutputs = new Set<string>();
    for (const item of batchWorkingAcceptedReviews) {
      if (!item || seenOutputs.has(item.outputId) || item.taskId !== receipt.taskId || item.intentEpoch !== receipt.intentEpoch || item.routingPolicyId !== receipt.policyId || item.model !== receipt.model) return null;
      if (!proposal.candidates.some(cand => cand.verdict === 'accept' && JSON.stringify(item.metRequirementIds) === JSON.stringify(cand.metRequirementIds) && JSON.stringify(item.unmetRequirementIds) === JSON.stringify(cand.unmetRequirementIds))) return null;
      seenOutputs.add(item.outputId);
    }
  }
  const rawBatchRepair = v?.batchWorkingRepairReviews === undefined ? null : readDenseDataArray(v.batchWorkingRepairReviews, GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxPlans);
  const batchWorkingRepairReviews = rawBatchRepair ? rawBatchRepair.map(parseGeneralImageRepairReviewReceipt) : null;
  if (v?.batchWorkingRepairReviews !== undefined) {
    if (!batchWorkingRepairReviews || batchWorkingRepairReviews.length === 0 || batchWorkingRepairReviews.some(item => item === null) || v.workingAcceptedReview !== undefined || v.workingRepairReview !== undefined || !receipt || proposal?.kind !== 'batch-critique' || (receipt.route !== 'critic' && receipt.route !== 'expert-critic')) return null;
    const seenOutputs = new Set<string>();
    for (const item of batchWorkingRepairReviews) {
      if (!item || seenOutputs.has(item.outputId) || item.route !== receipt.route || item.taskId !== receipt.taskId || item.intentEpoch !== receipt.intentEpoch || item.routingPolicyId !== receipt.policyId || item.model !== receipt.model) return null;
      if (!proposal.candidates.some(cand => cand.verdict === 'revise' && item.summary === cand.summary && JSON.stringify(item.issues) === JSON.stringify(cand.issues) && JSON.stringify(item.metRequirementIds) === JSON.stringify(cand.metRequirementIds) && JSON.stringify(item.unmetRequirementIds) === JSON.stringify(cand.unmetRequirementIds))) return null;
      seenOutputs.add(item.outputId);
    }
  }
  if (batchWorkingAcceptedReviews && batchWorkingRepairReviews) {
    const acceptedIds = new Set(batchWorkingAcceptedReviews.map(item => item!.outputId));
    if (batchWorkingRepairReviews.some(item => acceptedIds.has(item!.outputId))) return null;
  }
  return proposal && receipt
    ? {
        proposal,
        receipt,
        ...(workingRepairReview ? { workingRepairReview } : {}),
        ...(workingAcceptedReview ? { workingAcceptedReview } : {}),
        ...(batchWorkingAcceptedReviews ? { batchWorkingAcceptedReviews: Object.freeze(batchWorkingAcceptedReviews as NonNullable<typeof batchWorkingAcceptedReviews[number]>[]) } : {}),
        ...(batchWorkingRepairReviews ? { batchWorkingRepairReviews: Object.freeze(batchWorkingRepairReviews as NonNullable<typeof batchWorkingRepairReviews[number]>[]) } : {}),
      }
    : null;
}

function validCollectionAssets(assets: readonly (GeneralImageAssetInfo | null)[], reference: boolean): boolean {
  return assets.length === (reference ? 2 : 1) && assets[0]?.id === 'source' && assets[0].role === 'source' && assets[0].name === 'Source' && (!reference || assets[1]?.id === 'collection-reference' && assets[1].role === 'reference' && assets[1].name === 'Reference' && assets[1].width * assets[1].height <= 2_000_000);
}

export {
  parseGeneralImageClearUnconfirmedHoldResponse,
  parseGeneralImageResetUnreadableLedgerResponse,
  parseGeneralImageSetAllowanceResponse,
  parseGeneralImageSpendCallEntry,
  parseGeneralImageSpendLedgerSnapshot,
  parseGeneralImageWorkerSpendLedgerResponse,
  serializeGeneralImageClearUnconfirmedHoldResponse,
  serializeGeneralImageResetUnreadableLedgerResponse,
  serializeGeneralImageSetAllowanceResponse,
  serializeGeneralImageSpendCallEntry,
  serializeGeneralImageSpendLedgerSnapshot,
  serializeGeneralImageWorkerSpendLedgerResponse,
} from './spendLedgerProtocol';
