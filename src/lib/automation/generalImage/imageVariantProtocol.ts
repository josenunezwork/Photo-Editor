import { generalImagePngDataUrl } from './base64Shape';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { GENERAL_IMAGE_MAX_WIRE_BYTES } from './protocol';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_MODEL_CALL_CAP_BOUNDS, type GeneralImagePreview, type GeneralImageRequirementInfo } from './types';
import type { GeneralImageQualityCoverage } from './qualityEvidenceTypes';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA as SCHEMA, GENERAL_IMAGE_IMAGE_VARIANTS_REVISION as REVISION, GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION as SELECTION, GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION as REVOCATION, type GeneralImageImageVariantsCapability, type GeneralImageImageVariantsCapacity, type GeneralImageImageVariantPrompt, type GeneralImageImageVariantsProposal, type GeneralImageImageVariantSelectionRequest, type GeneralImageImageVariantSelectionChoice } from './imageVariantTypes';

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
