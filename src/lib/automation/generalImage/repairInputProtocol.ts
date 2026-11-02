import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { decodeGeneralImagePixels } from './pixels';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImagePixels } from './types';
import { parseGeneralImageWorkingScope } from './workingInputProtocol';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA as SCHEMA, GENERAL_IMAGE_REPAIR_ASSET_ID, GENERAL_IMAGE_REPAIR_INPUT_PURPOSE as PURPOSE, type GeneralImageRepairInputCapability, type GeneralImageRepairInputPlanningContext, type GeneralImageRepairReviewReceipt, type GeneralImageRepairActivationRequest, type GeneralImageRepairActivation, type GeneralImageRepairServiceInput, type GeneralImageRepairFootprintPayload } from './repairInputTypes';

const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const nullableHash = (value: unknown): value is string | null => value === null || hash(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
function issues(value: unknown): readonly string[] | null {
  const items = readDenseDataArray(value, 12);
  return items?.every(item => text(item, 2000)) ? Object.freeze(items as string[]) : null;
}
function ids(value: unknown): readonly string[] | null {
  const items = readDenseDataArray(value, GENERAL_IMAGE_LIMITS.maxLedgerRequirements);
  return items?.every(id) && new Set(items).size === items.length ? Object.freeze(items as string[]) : null;
}
export function parseGeneralImageRepairPixels(value: unknown): GeneralImagePixels | null {
  const v = readExactDataRecord(value, { required: ['width', 'height', 'rgbaBase64'] });
  if (!v) return null;
  const result = { width: v.width as number, height: v.height as number, rgbaBase64: v.rgbaBase64 as string };
  const bytes = decodeGeneralImagePixels(result);
  if (!bytes) return null;
  bytes.fill(0); return Object.freeze(result);
}
export function parseGeneralImageRepairInputCapability(value: unknown): GeneralImageRepairInputCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready'] });
  return v?.version === SCHEMA && typeof v.ready === 'boolean' ? Object.freeze({ version: SCHEMA, ready: v.ready }) : null;
}
export function parseGeneralImageRepairInputPlanningContext(value: unknown): GeneralImageRepairInputPlanningContext | null {
  const v = readExactDataRecord(value, { required: ['version', 'sourceAssetId', 'verdict', 'summary', 'issues'] });
  const findings = v ? issues(v.issues) : null;
  return v?.version === SCHEMA && v.sourceAssetId === GENERAL_IMAGE_REPAIR_ASSET_ID && v.verdict === 'revise' && text(v.summary, 4000) && findings
    ? Object.freeze({ version: SCHEMA, sourceAssetId: GENERAL_IMAGE_REPAIR_ASSET_ID, verdict: 'revise', summary: v.summary, issues: findings }) : null;
}
export function parseGeneralImageRepairReviewReceipt(value: unknown): GeneralImageRepairReviewReceipt | null {
  const v = readExactDataRecord(value, { required: ['version', 'purpose', 'verdict', 'taskId', 'intentEpoch', 'outputId', 'reviseReviewId', 'reviewSequence', 'scopeDigest', 'candidatePixelDigest', 'candidatePngDigest', 'effectiveMaskSha256', 'reviewInputDigest', 'routingPolicyId', 'route', 'model', 'summary', 'issues', 'metRequirementIds', 'unmetRequirementIds'] });
  const findings = v ? issues(v.issues) : null; const met = v ? ids(v.metRequirementIds) : null; const unmet = v ? ids(v.unmetRequirementIds) : null;
  if (!v || v.version !== SCHEMA || v.purpose !== PURPOSE || v.verdict !== 'revise' || !id(v.taskId) || !count(v.intentEpoch) || !id(v.outputId) || !id(v.reviseReviewId) || !count(v.reviewSequence) || v.reviewSequence < 1 || !hash(v.scopeDigest) || !hash(v.candidatePixelDigest) || !hash(v.candidatePngDigest) || !nullableHash(v.effectiveMaskSha256) || !hash(v.reviewInputDigest) || !hash(v.routingPolicyId) || (v.route !== 'critic' && v.route !== 'expert-critic') || (typeof v.model !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/.test(v.model)) || !text(v.summary, 4000) || !findings || !met || !unmet || met.length + unmet.length > GENERAL_IMAGE_LIMITS.maxLedgerRequirements || met.some(item => unmet.includes(item))) return null;
  return Object.freeze({ ...v, issues: findings, metRequirementIds: met, unmetRequirementIds: unmet }) as unknown as GeneralImageRepairReviewReceipt;
}
const scopeKeys = ['taskId', 'intentEpoch', 'sourceSha256', 'protectionMaskSha256', 'serviceContextDigest', 'width', 'height', 'goal', 'userDirections', 'requirements'] as const;
const activationKeys = ['version', 'purpose', 'outputId', 'reviseReviewId', 'reviewSequence', 'selectionRevision', 'scopeDigest', 'effectiveMaskSha256', ...scopeKeys] as const;
export function parseGeneralImageRepairActivationRequest(value: unknown): GeneralImageRepairActivationRequest | null {
  const v = readExactDataRecord(value, { required: activationKeys });
  const scope = v ? parseGeneralImageWorkingScope(Object.fromEntries(scopeKeys.map(key => [key, v[key]]))) : null;
  if (!v || v.version !== GENERAL_IMAGE_PROTOCOL || v.purpose !== PURPOSE || !scope || !hash(scope.serviceContextDigest) || !id(v.outputId) || !id(v.reviseReviewId) || !count(v.reviewSequence) || v.reviewSequence < 1 || !count(v.selectionRevision) || !hash(v.scopeDigest) || !nullableHash(v.effectiveMaskSha256)) return null;
  return Object.freeze({ ...scope, version: GENERAL_IMAGE_PROTOCOL, purpose: PURPOSE, outputId: v.outputId, reviseReviewId: v.reviseReviewId, reviewSequence: v.reviewSequence, selectionRevision: v.selectionRevision, scopeDigest: v.scopeDigest, serviceContextDigest: scope.serviceContextDigest, effectiveMaskSha256: v.effectiveMaskSha256 });
}
export function parseGeneralImageRepairActivation(value: unknown): GeneralImageRepairActivation | null {
  const v = readExactDataRecord(value, { required: [...activationKeys, 'activationId', 'candidatePixelDigest', 'candidatePngDigest', 'expiresAt'] });
  const request = v ? parseGeneralImageRepairActivationRequest(Object.fromEntries(activationKeys.map(key => [key, v[key]]))) : null;
  return v && request && id(v.activationId) && hash(v.candidatePixelDigest) && hash(v.candidatePngDigest) && count(v.expiresAt) && v.expiresAt > 0
    ? Object.freeze({ ...request, activationId: v.activationId, candidatePixelDigest: v.candidatePixelDigest, candidatePngDigest: v.candidatePngDigest, expiresAt: v.expiresAt }) : null;
}
export function parseGeneralImageRepairFootprintPayload(value: unknown): GeneralImageRepairFootprintPayload | null {
  const taskPermission = readExactDataRecord(value, { required: ['kind'] });
  if (taskPermission?.kind === 'task-permission') return Object.freeze({ kind: 'task-permission' });
  const retained = readExactDataRecord(value, { required: ['kind', 'pixels'] });
  const mask = retained ? parseGeneralImageRepairPixels(retained.pixels) : null;
  return retained?.kind === 'retained-mask' && mask ? Object.freeze({ kind: 'retained-mask', pixels: mask }) : null;
}
export function parseGeneralImageRepairServiceInput(value: unknown): GeneralImageRepairServiceInput | null {
  const v = readExactDataRecord(value, { required: ['purpose', 'activationId', 'selectionRevision', 'scopeDigest', 'pixels', 'footprint'] });
  const parent = v ? parseGeneralImageRepairPixels(v.pixels) : null;
  const footprint = v ? parseGeneralImageRepairFootprintPayload(v.footprint) : null;
  return v?.purpose === PURPOSE && id(v.activationId) && count(v.selectionRevision) && hash(v.scopeDigest) && parent && footprint && (footprint.kind !== 'retained-mask' || footprint.pixels.width === parent.width && footprint.pixels.height === parent.height)
    ? Object.freeze({ purpose: PURPOSE, activationId: v.activationId, selectionRevision: v.selectionRevision, scopeDigest: v.scopeDigest, pixels: parent, footprint }) : null;
}
