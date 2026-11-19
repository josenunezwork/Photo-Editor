import { generalImagePngDataUrl } from './base64Shape';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageAsset, parseGeneralImagePixels, parseGeneralImageImageServiceDescriptor, parseGeneralImageServiceResult, GENERAL_IMAGE_MAX_WIRE_BYTES } from './protocol';
import { parseGeneralImageAreaOrigin, parseGeneralImageEditScope } from './editScope';
import { parseGeneralImageModelReceipt } from './modelRouting';
import { parseGeneralImageImageServiceFailure } from './errors';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_MODEL_CALL_CAP_BOUNDS, GENERAL_IMAGE_PROTOCOL, type GeneralImagePreview, type GeneralImageRequirementInfo } from './types';
import type { GeneralImageQualityCoverage } from './qualityEvidenceTypes';
import { imageVariantsFitBounds } from './imageVariantBounds';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA as SCHEMA, GENERAL_IMAGE_IMAGE_VARIANTS_REVISION as REVISION, GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION as SELECTION, GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION as REVOCATION, type GeneralImageImageVariantsRevokeRequest, type GeneralImageImageVariantsRevokeResult, type GeneralImageImageVariantsCapability, type GeneralImageImageVariantsCapacity, type GeneralImageImageVariantPrompt, type GeneralImageImageVariantsProposal, type GeneralImageImageVariantsRequest, type GeneralImageImageVariantReceipt, type GeneralImageImageVariantOutcome, type GeneralImageImageVariantsResult, type GeneralImageImageVariantsSelectRequest, type GeneralImageImageVariantsSelectResult, type GeneralImageImageVariantsFinishRequest, type GeneralImageImageVariantsFinishResult, type GeneralImageImageVariantSelectionRequest, type GeneralImageImageVariantSelectionChoice } from './imageVariantTypes';

const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const count = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 4000;
const ceiling = (value: unknown): value is number => count(value, 100_000_000) && value > 0;
const fitsWire = (value: unknown): boolean => new TextEncoder().encode(JSON.stringify(value)).byteLength <= GENERAL_IMAGE_MAX_WIRE_BYTES;
function prompts(value: unknown, humanSelection = false): readonly GeneralImageImageVariantPrompt[] | null {
  const list = readDenseDataArray(value, 3);
  if (!list || list.length < (humanSelection ? 1 : 2)) return null;
  const parsed = list.map(raw => {
    const v = readExactDataRecord(raw, { required: ['prompt', 'explanation'] });
    return v && text(v.prompt) && text(v.explanation) ? Object.freeze({ prompt: v.prompt, explanation: v.explanation }) : null;
  });
  return parsed.every((v): v is GeneralImageImageVariantPrompt => v !== null) && (humanSelection || new Set(parsed.map(v => v.prompt)).size === parsed.length) ? Object.freeze(parsed) : null;
}
export function parseGeneralImageImageVariantsCapability(value: unknown): GeneralImageImageVariantsCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'executionRevision', 'ready', 'maxVariants', 'selection', 'revocation'], optional: ['humanSelection'] });
  return (v?.humanSelection === undefined || v.humanSelection === true) && v?.version === SCHEMA && v.executionRevision === REVISION && typeof v.ready === 'boolean' && v.maxVariants === 3 && v.selection === SELECTION && v.revocation === REVOCATION
    ? Object.freeze({ version: SCHEMA, executionRevision: REVISION, ready: v.ready, maxVariants: 3, selection: SELECTION, revocation: REVOCATION, ...(v.humanSelection === true ? { humanSelection: true as const } : {}) }) : null;
}
export function parseGeneralImageImageVariantsCapacity(value: unknown): GeneralImageImageVariantsCapacity | null {
  const v = readExactDataRecord(value, { required: ['version', 'maxVariantsNow', 'remainingImageCalls', 'imageCeilingMicros', 'remainingImageMicros', 'expertReviewCeilingMicros', 'remainingReviewCalls', 'remainingModelMicros', 'candidateSlots', 'selectorCalls', 'selectorCeilingMicros'] });
  if (!v || v.version !== SCHEMA || v.maxVariantsNow !== 0 && v.maxVariantsNow !== 2 && v.maxVariantsNow !== 3 || v.selectorCalls !== 1
    || !count(v.remainingImageCalls, GENERAL_IMAGE_LIMITS.maxExperiments) || !ceiling(v.imageCeilingMicros) || !count(v.remainingImageMicros)
    || !ceiling(v.expertReviewCeilingMicros) || !count(v.remainingReviewCalls, GENERAL_IMAGE_MODEL_CALL_CAP_BOUNDS.max) || !count(v.remainingModelMicros)
    || !count(v.candidateSlots, GENERAL_IMAGE_LIMITS.maxCandidates) || !ceiling(v.selectorCeilingMicros)) return null;
  if (v.maxVariantsNow > 0 && (v.remainingImageCalls < v.maxVariantsNow || v.remainingImageMicros < v.maxVariantsNow * v.imageCeilingMicros
    || v.remainingReviewCalls < v.maxVariantsNow + 1 || v.remainingModelMicros < v.maxVariantsNow * v.expertReviewCeilingMicros + v.selectorCeilingMicros || v.candidateSlots < v.maxVariantsNow)) return null;
  return Object.freeze({ version: SCHEMA, maxVariantsNow: v.maxVariantsNow, remainingImageCalls: v.remainingImageCalls, imageCeilingMicros: v.imageCeilingMicros, remainingImageMicros: v.remainingImageMicros, expertReviewCeilingMicros: v.expertReviewCeilingMicros, remainingReviewCalls: v.remainingReviewCalls, remainingModelMicros: v.remainingModelMicros, candidateSlots: v.candidateSlots, selectorCalls: 1, selectorCeilingMicros: v.selectorCeilingMicros });
}
export function parseGeneralImageImageVariantsProposal(value: unknown): GeneralImageImageVariantsProposal | null {
  const v = readExactDataRecord(value, { required: ['kind', 'sourceAssetId', 'maskAssetId', 'variants', 'explanation'], optional: ['requirementIds'] });
  const variants = v ? prompts(v.variants) : null;
  const ids = v?.requirementIds == null ? [] : readDenseDataArray(v.requirementIds, GENERAL_IMAGE_LIMITS.maxRequirements);
  return v?.kind === 'image-edit-variants' && v.sourceAssetId === 'source' && (v.maskAssetId === null || id(v.maskAssetId)) && variants && text(v.explanation) && ids && ids.every(id) && new Set(ids).size === ids.length
    ? Object.freeze({ kind: 'image-edit-variants', sourceAssetId: 'source', maskAssetId: v.maskAssetId, variants, explanation: v.explanation, requirementIds: Object.freeze(ids as string[]) }) : null;
}
export function parseGeneralImageImageVariantsRequest(value: unknown): GeneralImageImageVariantsRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'requestId', 'source', 'mask', 'variants', 'imageService', 'maxCostMicrosPerCall', 'reviewCeilingMicros', 'selectorCeilingMicros'], optional: ['humanSelection', 'maskOrigin', 'editScope'] });
  const maskOrigin = v?.maskOrigin === undefined ? undefined : parseGeneralImageAreaOrigin(v.maskOrigin);
  if (v?.maskOrigin !== undefined && !maskOrigin) return null;
  const editScope = v?.editScope === undefined ? undefined : parseGeneralImageEditScope(v.editScope);
  if (v?.editScope !== undefined && !editScope) return null;
  const source = v ? parseGeneralImageAsset(v.source) : null;
  const mask = v?.mask === null ? null : parseGeneralImageAsset(v?.mask);
  const variants = v ? prompts(v.variants, v.humanSelection === true) : null;
  const imageService = v ? parseGeneralImageImageServiceDescriptor(v.imageService) : null;
  if (!v || v.humanSelection !== undefined && v.humanSelection !== true || v.version !== GENERAL_IMAGE_PROTOCOL || !id(v.taskId) || !count(v.intentEpoch) || !id(v.requestId) || !source || source.id !== 'source' || source.role !== 'source'
    || v.mask !== null && (!mask || mask.role !== 'mask' || mask.id === source.id || mask.width !== source.width || mask.height !== source.height)
    || !variants || v.humanSelection === true && variants.length !== 3 && variants.length !== 1 || !imageService || !ceiling(v.maxCostMicrosPerCall) || v.maxCostMicrosPerCall > imageService.maxCostMicrosPerCall || !ceiling(v.reviewCeilingMicros) || !ceiling(v.selectorCeilingMicros)
    || !imageVariantsFitBounds({ width: source.width, height: source.height, hasMask: mask !== null, variants: variants.length as 1 | 2 | 3, availableCandidateSlots: GENERAL_IMAGE_LIMITS.maxCandidates })) return null;
  const result = Object.freeze({ version: GENERAL_IMAGE_PROTOCOL, taskId: v.taskId, intentEpoch: v.intentEpoch, requestId: v.requestId, ...(v.humanSelection === true ? { humanSelection: true as const } : {}), source: Object.freeze(source), mask: mask ? Object.freeze(mask) : null, ...(maskOrigin ? { maskOrigin } : {}), ...(editScope ? { editScope } : {}), variants, imageService: Object.freeze(imageService), maxCostMicrosPerCall: v.maxCostMicrosPerCall, reviewCeilingMicros: v.reviewCeilingMicros, selectorCeilingMicros: v.selectorCeilingMicros });
  return fitsWire(result) ? result : null;
}
function receipt(value: unknown): GeneralImageImageVariantReceipt | null {
  const v = readExactDataRecord(value, { required: ['taskId', 'intentEpoch', 'batchId', 'variantId', 'ordinal', 'reservedMicros', 'retainedMicros', 'dispatch', 'dispatchedAt', 'settledAt'], optional: ['actual'] });
  if (!v || !id(v.taskId) || !count(v.intentEpoch) || !id(v.batchId) || !id(v.variantId) || !count(v.ordinal, 2) || !ceiling(v.reservedMicros) || !count(v.retainedMicros, Number.MAX_SAFE_INTEGER)
    || v.dispatch !== 'sent' && v.dispatch !== 'notSent' && v.dispatch !== 'unknown' || !count(v.settledAt)
    || v.dispatchedAt !== null && (!count(v.dispatchedAt) || v.dispatchedAt > v.settledAt)
    || v.dispatch === 'sent' && v.dispatchedAt === null || v.dispatch === 'notSent' && (v.dispatchedAt !== null || v.retainedMicros !== 0)
    ) return null;
  const rawActual = v.actual === undefined ? null : readExactDataRecord(v.actual, {required:['chargedMicros','costStatus','reservedMicros','usage']});
  const actual = rawActual ? parseGeneralImageServiceResult({...rawActual,pixels:{width:1,height:1,rgbaBase64:'AAAAAA=='},summary:'Receipt',measurements:{}}) : null;
  if (v.actual !== undefined && (!actual || actual.costStatus !== 'actual' || v.dispatch !== 'sent' || actual.reservedMicros !== v.reservedMicros || actual.chargedMicros !== v.retainedMicros)) return null;
  if (!actual && v.dispatch !== 'notSent' && v.retainedMicros !== v.reservedMicros) return null;
  return Object.freeze({ taskId: v.taskId, intentEpoch: v.intentEpoch, batchId: v.batchId, variantId: v.variantId, ordinal: v.ordinal, reservedMicros: v.reservedMicros, retainedMicros: v.retainedMicros, dispatch: v.dispatch, dispatchedAt: v.dispatchedAt as number | null, settledAt: v.settledAt, ...(actual ? { actual: {chargedMicros:actual.chargedMicros,costStatus:actual.costStatus,reservedMicros:actual.reservedMicros,usage:actual.usage} } : {}) });
}
export function parseGeneralImageImageVariantOutcome(value: unknown): GeneralImageImageVariantOutcome | null {
  const success = readExactDataRecord(value, { required: ['kind', 'receipt', 'result'] });
  if (success?.kind === 'candidate') {
    const paid = receipt(success.receipt); const result = parseGeneralImageServiceResult(success.result); const proof = result?.workingOutput;
    return paid && paid.dispatch === 'sent' && result && !result.method && proof && proof.taskId === paid.taskId && proof.intentEpoch === paid.intentEpoch && (result.costStatus === 'actual' ? paid.actual && JSON.stringify(paid.actual.usage) === JSON.stringify(result.usage) && result.reservedMicros === paid.reservedMicros && result.chargedMicros === paid.retainedMicros : result.chargedMicros <= paid.reservedMicros && paid.retainedMicros === paid.reservedMicros)
      ? Object.freeze({ kind: 'candidate', receipt: paid, result: Object.freeze({ ...result, pixels: Object.freeze(result.pixels), measurements: Object.freeze(result.measurements), workingOutput: Object.freeze(proof) }) }) : null;
  }
  const failed = readExactDataRecord(value, { required: ['kind', 'receipt', 'failure'] });
  const paid = failed ? receipt(failed.receipt) : null; const failure = failed ? parseGeneralImageImageServiceFailure(failed.failure) : null;
  return failed?.kind === 'failed' && paid && failure && paid.dispatch === failure.dispatch && paid.retainedMicros === (paid.dispatch === 'notSent' ? 0 : paid.actual?.chargedMicros ?? paid.reservedMicros) ? Object.freeze({ kind: 'failed', receipt: paid, failure: Object.freeze(failure) }) : null;
}
export function parseGeneralImageImageVariantsResult(value: unknown): GeneralImageImageVariantsResult | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'requestId', 'batchId', 'selection', 'outcomes', 'reviewHolds', 'selectorHoldMicros'], optional: ['humanSelection'] });
  const raw = v ? readDenseDataArray(v.outcomes, 3) : null; const outcomes = raw?.map(parseGeneralImageImageVariantOutcome);
  const rawHolds = v ? readDenseDataArray(v.reviewHolds, 3) : null;
  const holds = rawHolds?.map(raw => {
    const h = readExactDataRecord(raw, { required: ['variantId', 'outputId', 'candidatePixelDigest', 'ceilingMicros'] });
    return h && id(h.variantId) && id(h.outputId) && hash(h.candidatePixelDigest) && ceiling(h.ceilingMicros) ? Object.freeze({ variantId: h.variantId, outputId: h.outputId, candidatePixelDigest: h.candidatePixelDigest, ceilingMicros: h.ceilingMicros }) : null;
  });
  if (!v || v.version !== SCHEMA || !id(v.taskId) || !count(v.intentEpoch) || !id(v.requestId) || !id(v.batchId) || v.selection !== SELECTION || !outcomes || outcomes.length < (v.humanSelection === true ? 1 : 2)
    || !outcomes.every((entry): entry is GeneralImageImageVariantOutcome => entry !== null) || !holds || holds.some(h => !h) || !count(v.selectorHoldMicros) || (v.humanSelection === true ? v.selectorHoldMicros !== 0 || holds.length !== 0 : v.humanSelection !== undefined || !ceiling(v.selectorHoldMicros))) return null;
  if (new Set(outcomes.map(o => o.receipt.variantId)).size !== outcomes.length || new Set(outcomes.map(o => o.receipt.ordinal)).size !== outcomes.length
    || outcomes.some(o => o.receipt.taskId !== v.taskId || o.receipt.intentEpoch !== v.intentEpoch || o.receipt.batchId !== v.batchId || o.receipt.ordinal >= outcomes.length)) return null;
  const successes = outcomes.filter((o): o is Extract<GeneralImageImageVariantOutcome, { kind: 'candidate' }> => o.kind === 'candidate');
  const common = successes[0]?.result.workingOutput;
  if (common && !imageVariantsFitBounds({ width: common.width, height: common.height, hasMask: common.protectionMaskSha256 !== null, variants: outcomes.length as 1 | 2 | 3, availableCandidateSlots: GENERAL_IMAGE_LIMITS.maxCandidates })) return null;
  if (common && successes.some(o => { const proof = o.result.workingOutput; return !proof || proof.width !== common.width || proof.height !== common.height || proof.sourceSha256 !== common.sourceSha256 || proof.protectionMaskSha256 !== common.protectionMaskSha256 || proof.scopeDigest !== common.scopeDigest || proof.serviceContextDigest !== common.serviceContextDigest || proof.effectiveMaskSha256 !== common.effectiveMaskSha256; })) return null;
  if ((!v.humanSelection && holds.length !== successes.length) || new Set(holds.map(h => h?.variantId)).size !== holds.length || new Set(successes.map(o => o.result.workingOutput?.outputId)).size !== successes.length
    || holds.some(h => !h || !successes.some(o => o.receipt.variantId === h.variantId && o.result.workingOutput?.outputId === h.outputId && o.result.workingOutput?.candidatePixelDigest === h.candidatePixelDigest))) return null;
  const result = Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, requestId: v.requestId, batchId: v.batchId, ...(v.humanSelection === true ? { humanSelection: true as const } : {}), selection: SELECTION, outcomes: Object.freeze(outcomes), reviewHolds: Object.freeze(holds as NonNullable<typeof holds[number]>[]), selectorHoldMicros: v.selectorHoldMicros });
  return fitsWire(result) ? result : null;
}
export function parseGeneralImageImageVariantsSelectRequest(value: unknown): GeneralImageImageVariantsSelectRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'batchId', 'candidates'] });
  const raw = v ? readDenseDataArray(v.candidates, 3) : null;
  const candidates = raw?.map(raw => { const c = readExactDataRecord(raw, { required: ['variantId', 'pixels'] }); const pixels = c ? parseGeneralImagePixels(c.pixels) : null; return c && id(c.variantId) && pixels ? Object.freeze({ variantId: c.variantId, pixels: Object.freeze(pixels) }) : null; });
  if (!v || v.version !== SCHEMA || !id(v.taskId) || !count(v.intentEpoch) || !id(v.batchId) || !candidates || candidates.some(c => !c) || new Set(candidates.map(c => c?.variantId)).size !== candidates.length) return null;
  const result = Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, batchId: v.batchId, candidates: Object.freeze(candidates as NonNullable<typeof candidates[number]>[]) });
  return fitsWire(result) ? result : null;
}
export function parseGeneralImageImageVariantsSelectResult(value: unknown): GeneralImageImageVariantsSelectResult | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'batchId', 'outcome', 'selectedVariantId', 'receipt'] });
  const paid = v?.receipt === null ? null : parseGeneralImageModelReceipt(v?.receipt);
  if (!v || v.version !== SCHEMA || !id(v.taskId) || !count(v.intentEpoch) || !id(v.batchId) || typeof v.outcome !== 'string' || !['selected', 'single-eligible', 'none-eligible', 'declined', 'invalid-choice', 'uncertain'].includes(v.outcome)
    || v.receipt !== null && (!paid || paid.taskId !== v.taskId || paid.intentEpoch !== v.intentEpoch || paid.route !== 'expert-critic')) return null;
  const selected = v.outcome === 'selected' || v.outcome === 'single-eligible';
  if (selected ? !id(v.selectedVariantId) : v.selectedVariantId !== null) return null;
  if (v.outcome === 'single-eligible' || v.outcome === 'none-eligible') { if (paid !== null) return null; }
  else if (v.outcome !== 'uncertain' && paid === null) return null;
  return Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, batchId: v.batchId, outcome: v.outcome as GeneralImageImageVariantsSelectResult['outcome'], selectedVariantId: v.selectedVariantId as string | null, receipt: paid ? Object.freeze({ ...paid, usage: paid.usage ? Object.freeze(paid.usage) : null }) : null });
}
export function parseGeneralImageImageVariantsFinishRequest(value: unknown): GeneralImageImageVariantsFinishRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'batchId'] });
  return v?.version === SCHEMA && id(v.taskId) && count(v.intentEpoch) && id(v.batchId) ? Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, batchId: v.batchId }) : null;
}
export function parseGeneralImageImageVariantsFinishResult(value: unknown): GeneralImageImageVariantsFinishResult | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'batchId', 'finished'] });
  const binding = v ? parseGeneralImageImageVariantsFinishRequest({ version: v.version, taskId: v.taskId, intentEpoch: v.intentEpoch, batchId: v.batchId }) : null;
  return binding && v?.finished === true ? Object.freeze({ ...binding, finished: true }) : null;
}
function selectionPreview(value: unknown, role: 'source' | 'candidate'): GeneralImagePreview | null {
  const v = readExactDataRecord(value, { required: ['assetId', 'role', 'dataUrl', 'width', 'height'] });
  return v && id(v.assetId) && v.role === role && count(v.width, 512) && v.width > 0 && count(v.height, 512) && v.height > 0
    && typeof v.dataUrl === 'string' && v.dataUrl.length <= 1_500_000 && generalImagePngDataUrl(v.dataUrl)
    ? Object.freeze({ assetId: v.assetId, role, dataUrl: v.dataUrl, width: v.width, height: v.height }) : null;
}
function selectionCoverage(value: unknown): GeneralImageQualityCoverage | null {
  const v = readExactDataRecord(value, { required: ['individualFullView', 'nativeDetail', 'wholeNativeView', 'nativeDetailRects', 'sheetTriage', 'detailUnavailable'] });
  const raw = v ? readDenseDataArray(v.nativeDetailRects, 17) : null;
  const rects = raw?.map(raw => {
    const r = readExactDataRecord(raw, { required: ['x', 'y', 'width', 'height'] });
    return r && count(r.x, GENERAL_IMAGE_LIMITS.maxPixels) && count(r.y, GENERAL_IMAGE_LIMITS.maxPixels) && count(r.width, GENERAL_IMAGE_LIMITS.maxPixels) && r.width > 0 && count(r.height, GENERAL_IMAGE_LIMITS.maxPixels) && r.height > 0
      ? Object.freeze({ x: r.x, y: r.y, width: r.width, height: r.height }) : null;
  });
  if (!v || typeof v.individualFullView !== 'boolean' || typeof v.nativeDetail !== 'boolean' || typeof v.wholeNativeView !== 'boolean' || typeof v.sheetTriage !== 'boolean' || typeof v.detailUnavailable !== 'boolean' || !rects || rects.some(r => !r) || v.nativeDetail !== (rects.length > 0)) return null;
  return Object.freeze({ individualFullView: v.individualFullView, nativeDetail: v.nativeDetail, wholeNativeView: v.wholeNativeView, nativeDetailRects: Object.freeze(rects as NonNullable<typeof rects[number]>[]), sheetTriage: v.sheetTriage, detailUnavailable: v.detailUnavailable });
}
export function parseGeneralImageImageVariantSelectionRequest(value: unknown): GeneralImageImageVariantSelectionRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'batchId', 'selectionId', 'requestDigest', 'routingPolicyId', 'goal', 'userDirections', 'requirements', 'source', 'candidates', 'maxModelCostMicros'] });
  const directions = v ? readDenseDataArray(v.userDirections, GENERAL_IMAGE_LIMITS.maxHistory) : null;
  const rawRequirements = v ? readDenseDataArray(v.requirements, GENERAL_IMAGE_LIMITS.maxRequirements) : null;
  const requirements = rawRequirements?.map(raw => { const r = readExactDataRecord(raw, { required: ['id', 'text'] }); return r && id(r.id) && typeof r.text === 'string' && r.text.trim() && r.text.length <= GENERAL_IMAGE_LIMITS.maxRequirementCharacters ? Object.freeze({ id: r.id, text: r.text }) : null; });
  const source = v ? selectionPreview(v.source, 'source') : null;
  const rawCandidates = v ? readDenseDataArray(v.candidates, 3) : null;
  const candidates = rawCandidates?.map(raw => { const c = readExactDataRecord(raw, { required: ['alias', 'preview', 'coverage', 'detailAvailability'] }); const preview = c ? selectionPreview(c.preview, 'candidate') : null; const coverage = c ? selectionCoverage(c.coverage) : null; return c && id(c.alias) && preview && c.alias === preview.assetId && coverage && (c.detailAvailability === 'available' || c.detailAvailability === 'unavailable') && coverage.detailUnavailable === (c.detailAvailability === 'unavailable') ? Object.freeze({ alias: c.alias, preview, coverage, detailAvailability: c.detailAvailability as 'available' | 'unavailable' }) : null; });
  if (!v || v.version !== SCHEMA || !id(v.taskId) || !count(v.intentEpoch) || !id(v.batchId) || !id(v.selectionId) || !hash(v.requestDigest) || !hash(v.routingPolicyId) || !text(v.goal) || !directions || !directions.every(text) || !requirements || requirements.length < 1 || requirements.some(r => !r)
    || new Set(requirements.map(r => r?.id)).size !== requirements.length || !source || !candidates || candidates.length < 2 || candidates.some(c => !c) || new Set(candidates.map(c => c?.alias)).size !== candidates.length || candidates.some(c => c?.alias === source.assetId) || !ceiling(v.maxModelCostMicros)) return null;
  const result = Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, batchId: v.batchId, selectionId: v.selectionId, requestDigest: v.requestDigest, routingPolicyId: v.routingPolicyId, goal: v.goal, userDirections: Object.freeze(directions as string[]), requirements: Object.freeze(requirements as GeneralImageRequirementInfo[]), source, candidates: Object.freeze(candidates as NonNullable<typeof candidates[number]>[]), maxModelCostMicros: v.maxModelCostMicros });
  return fitsWire(result) ? result : null;
}
export function parseGeneralImageImageVariantSelectionChoice(value: unknown): GeneralImageImageVariantSelectionChoice | null {
  const v = readExactDataRecord(value, { required: ['selectedAlias', 'explanation'] });
  return v && (v.selectedAlias === null || id(v.selectedAlias)) && text(v.explanation) ? Object.freeze({ selectedAlias: v.selectedAlias, explanation: v.explanation }) : null;
}

export function parseGeneralImageImageVariantsRevokeRequest(value: unknown): GeneralImageImageVariantsRevokeRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'requestId'] });
  return v?.version === SCHEMA && id(v.taskId) && count(v.intentEpoch) && id(v.requestId)
    ? Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, requestId: v.requestId }) : null;
}
export function parseGeneralImageImageVariantsRevokeResult(value: unknown): GeneralImageImageVariantsRevokeResult | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'requestId', 'revoked', 'drained', 'generationAdmitted', 'imageReceipts', 'drainedAt'] });
  const binding = v ? parseGeneralImageImageVariantsRevokeRequest({ version: v.version, taskId: v.taskId, intentEpoch: v.intentEpoch, requestId: v.requestId }) : null;
  const raw = v ? readDenseDataArray(v.imageReceipts, 3) : null;
  const receipts = raw?.map(receipt);
  if (!v || !binding || v.revoked !== true || v.drained !== true || typeof v.generationAdmitted !== 'boolean' || !count(v.drainedAt)
    || !receipts || !receipts.every((entry): entry is GeneralImageImageVariantReceipt => entry !== null)
    || (v.generationAdmitted ? receipts.length < 1 : receipts.length !== 0)) return null;
  const batchId = receipts[0]?.batchId;
  if (new Set(receipts.map(entry => entry.variantId)).size !== receipts.length || new Set(receipts.map(entry => entry.ordinal)).size !== receipts.length
    || receipts.some(entry => entry.taskId !== binding.taskId || entry.intentEpoch !== binding.intentEpoch || entry.batchId !== batchId || entry.ordinal >= receipts.length || entry.settledAt > (v.drainedAt as number))) return null;
  return Object.freeze({ ...binding, revoked: true, drained: true, generationAdmitted: v.generationAdmitted, imageReceipts: Object.freeze(receipts), drainedAt: v.drainedAt });
}
