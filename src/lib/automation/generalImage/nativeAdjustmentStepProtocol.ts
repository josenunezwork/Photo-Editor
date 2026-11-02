import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageCompositionPlan } from './compositionProtocol';
import { decodeGeneralImagePixels } from './pixels';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImagePixels } from './types';
import { parseGeneralImageWorkingScope } from './workingInputProtocol';
import { GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA as SCHEMA, GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_REVISION as REVISION, GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_LIMIT as LIMIT, type GeneralImageNativeAdjustmentStep, type GeneralImageNativeAdjustmentStepProposal, type GeneralImageNativeAdjustmentStepCapability, type GeneralImageNativeAdjustmentStepPlanningContext, type GeneralImageNativeAdjustmentFootprint, type GeneralImageNativeAdjustmentBaseRequest, type GeneralImageNativeAdjustmentBaseAttestation, type GeneralImageNativeAdjustmentBaseConsumeRequest, type GeneralImageNativeAdjustmentBaseConsumption, type GeneralImageNativeOriginalAdjustment, type GeneralImageNativeCurrentAdjustment } from './nativeAdjustmentStepTypes';

const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const budget = { maxDepth: 8, maxNodes: 400, maxStringCodeUnits: 8000, maxUtf8Bytes: 16000 };
function freezeData(value: unknown): void {
  if (value !== null && typeof value === 'object') { Object.values(value).forEach(freezeData); Object.freeze(value); }
}
function adjustment(value: unknown): GeneralImageNativeOriginalAdjustment | null {
  try {
    // Canonical cloning rejects sparse/accessor arrays and detaches every numeric control from the proposal.
    const detached: unknown = JSON.parse(canonicalStableJson(value, budget));
    const parsed = parseGeneralImageCompositionPlan(detached);
    if (parsed?.kind !== 'masked-adjustment') return null;
    freezeData(parsed);
    return parsed;
  } catch { return null; }
}
export function parseGeneralImageNativeAdjustmentStep(value: unknown): GeneralImageNativeAdjustmentStep | null {
  const v = readExactDataRecord(value, { required: ['base', 'operations'] });
  const operations = v ? readDenseDataArray(v.operations, LIMIT) : null;
  if (!v || (v.base !== 'ORIGINAL' && v.base !== 'CURRENT') || !operations?.length) return null;
  if (v.base === 'ORIGINAL') {
    const parsed = operations.map(adjustment);
    return parsed.every(operation => operation !== null) ? Object.freeze({ base: 'ORIGINAL', operations: Object.freeze(parsed as GeneralImageNativeOriginalAdjustment[]) }) : null;
  }
  const parsed = operations.map(operation => {
    const current = readExactDataRecord(operation, { required: ['adjustment', 'values', 'name'] });
    if (!current) return null;
    // This syntactic adapter never creates a region resource or forwards its validation-only identifier.
    const checked = adjustment({ kind: 'masked-adjustment', regionId: 'validation-only', ...current });
    if (!checked) return null;
    const { kind: _kind, regionId: _regionId, ...result } = checked;
    return result as GeneralImageNativeCurrentAdjustment;
  });
  return parsed.every(operation => operation !== null) ? Object.freeze({ base: 'CURRENT', operations: Object.freeze(parsed as GeneralImageNativeCurrentAdjustment[]) }) : null;
}
export function parseGeneralImageNativeAdjustmentStepProposal(value: unknown): GeneralImageNativeAdjustmentStepProposal | null {
  const v = readExactDataRecord(value, { required: ['kind', 'base', 'operations', 'explanation'], optional: ['requirementIds'] });
  const step = v ? parseGeneralImageNativeAdjustmentStep({ base: v.base, operations: v.operations }) : null;
  const ids = v?.requirementIds === undefined ? [] : readDenseDataArray(v.requirementIds, GENERAL_IMAGE_LIMITS.maxRequirements);
  return v?.kind === 'native-adjustment-step' && step && typeof v.explanation === 'string' && v.explanation.trim().length > 0 && v.explanation.length <= 4000 && ids && ids.every(id) && new Set(ids).size === ids.length
    ? Object.freeze({ kind: 'native-adjustment-step', ...step, explanation: v.explanation, requirementIds: Object.freeze(ids as string[]) }) : null;
}
export function parseGeneralImageNativeAdjustmentStepCapability(value: unknown): GeneralImageNativeAdjustmentStepCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'executionRevision', 'ready'] });
  return v?.version === SCHEMA && v.executionRevision === REVISION && typeof v.ready === 'boolean' ? Object.freeze({ version: SCHEMA, executionRevision: REVISION, ready: v.ready }) : null;
}
export function parseGeneralImageNativeAdjustmentStepPlanningContext(value: unknown): GeneralImageNativeAdjustmentStepPlanningContext | null {
  const v = readExactDataRecord(value, { required: ['version', 'bases', 'remainingOperations'] });
  const bases = v ? readDenseDataArray(v.bases, 2) : null;
  return v?.version === SCHEMA && bases?.length && bases.every(base => base === 'ORIGINAL' || base === 'CURRENT') && new Set(bases).size === bases.length && count(v.remainingOperations) && v.remainingOperations <= GENERAL_IMAGE_LIMITS.maxExperiments
    ? Object.freeze({ version: SCHEMA, bases: Object.freeze(bases as ('ORIGINAL' | 'CURRENT')[]), remainingOperations: v.remainingOperations }) : null;
}
export function parseGeneralImageNativeAdjustmentFootprint(value: unknown): GeneralImageNativeAdjustmentFootprint | null {
  const v = readExactDataRecord(value, { required: ['kind', 'maskSha256'] });
  return v?.kind === 'registered-effective-mask' && hash(v.maskSha256) ? Object.freeze({ kind: v.kind, maskSha256: v.maskSha256 })
    : v?.kind === 'original-permission' && v.maskSha256 === null ? Object.freeze({ kind: v.kind, maskSha256: null }) : null;
}
const scopeKeys = ['taskId', 'intentEpoch', 'sourceSha256', 'protectionMaskSha256', 'serviceContextDigest', 'width', 'height', 'goal', 'userDirections', 'requirements'] as const;
const baseKeys = ['version', 'purpose', 'outputId', 'acceptedReviewId', 'selectionRevision', 'scopeDigest', 'footprint', ...scopeKeys] as const;
function base(value: unknown, candidateRequired: boolean): GeneralImageNativeAdjustmentBaseRequest | Omit<GeneralImageNativeAdjustmentBaseRequest, 'candidate'> | null {
  const v = readExactDataRecord(value, { required: [...baseKeys, ...(candidateRequired ? ['candidate'] : [])] });
  const scope = v ? parseGeneralImageWorkingScope(Object.fromEntries(scopeKeys.map(key => [key, v[key]]))) : null;
  const footprint = v ? parseGeneralImageNativeAdjustmentFootprint(v.footprint) : null;
  if (!v || v.version !== GENERAL_IMAGE_PROTOCOL || v.purpose !== 'native-adjustment' || !id(v.outputId) || !id(v.acceptedReviewId) || !count(v.selectionRevision) || !hash(v.scopeDigest) || !scope || !footprint) return null;
  let candidate: GeneralImagePixels | null = null;
  if (candidateRequired) {
    const raw = readExactDataRecord(v.candidate, { required: ['width', 'height', 'rgbaBase64'] });
    if (!raw || raw.width !== scope.width || raw.height !== scope.height) return null;
    candidate = { width: raw.width as number, height: raw.height as number, rgbaBase64: raw.rgbaBase64 as string };
    const bytes = decodeGeneralImagePixels(candidate);
    if (!bytes) return null;
    bytes.fill(0); Object.freeze(candidate);
  }
  return Object.freeze({ ...scope, version: GENERAL_IMAGE_PROTOCOL, purpose: 'native-adjustment', outputId: v.outputId, acceptedReviewId: v.acceptedReviewId, selectionRevision: v.selectionRevision, scopeDigest: v.scopeDigest, footprint, ...(candidate ? { candidate } : {}) });
}
export function parseGeneralImageNativeAdjustmentBaseRequest(value: unknown): GeneralImageNativeAdjustmentBaseRequest | null {
  return base(value, true) as GeneralImageNativeAdjustmentBaseRequest | null;
}
export function parseGeneralImageNativeAdjustmentBaseAttestation(value: unknown): GeneralImageNativeAdjustmentBaseAttestation | null {
  const v = readExactDataRecord(value, { required: [...baseKeys, 'attestationId', 'candidatePixelDigest', 'candidatePngDigest', 'expiresAt'] });
  const common = v ? base(Object.fromEntries(baseKeys.map(key => [key, v[key]])), false) : null;
  return v && common && id(v.attestationId) && hash(v.candidatePixelDigest) && hash(v.candidatePngDigest) && count(v.expiresAt) && v.expiresAt > 0
    ? Object.freeze({ ...common, attestationId: v.attestationId, candidatePixelDigest: v.candidatePixelDigest, candidatePngDigest: v.candidatePngDigest, expiresAt: v.expiresAt }) : null;
}
const consumeKeys = ['version', 'purpose', 'taskId', 'intentEpoch', 'attestationId', 'selectionRevision', 'scopeDigest'] as const;
export function parseGeneralImageNativeAdjustmentBaseConsumeRequest(value: unknown): GeneralImageNativeAdjustmentBaseConsumeRequest | null {
  const v = readExactDataRecord(value, { required: consumeKeys });
  return v?.version === GENERAL_IMAGE_PROTOCOL && v.purpose === 'native-adjustment' && id(v.taskId) && count(v.intentEpoch) && id(v.attestationId) && count(v.selectionRevision) && hash(v.scopeDigest)
    ? Object.freeze({ version: GENERAL_IMAGE_PROTOCOL, purpose: 'native-adjustment', taskId: v.taskId, intentEpoch: v.intentEpoch, attestationId: v.attestationId, selectionRevision: v.selectionRevision, scopeDigest: v.scopeDigest }) : null;
}
export function parseGeneralImageNativeAdjustmentBaseConsumption(value: unknown): GeneralImageNativeAdjustmentBaseConsumption | null {
  const v = readExactDataRecord(value, { required: [...consumeKeys, 'consumed'] });
  const common = v ? parseGeneralImageNativeAdjustmentBaseConsumeRequest(Object.fromEntries(consumeKeys.map(key => [key, v[key]]))) : null;
  return v?.consumed === true && common ? Object.freeze({ ...common, consumed: true }) : null;
}
