import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation, parseGeneralImageMethodInvocation, parseGeneralImageMethodVersion, validateGeneralImageMethodInvocation } from './methodProtocol';
import { digestGeneralImageImageServiceContext } from './imageServiceContext';
import { parseGeneralImageModelRoutingPolicy } from './modelRouting';
import { parseGeneralImageAsset, parseGeneralImageImageServiceDescriptor } from './protocol';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import { GENERAL_IMAGE_COHORT_LIMITS as LIMIT, type GeneralImageCohortContinue, type GeneralImageCohortAdmission, type GeneralImageCohortBudgets, type GeneralImageCohortItemAdmission, type GeneralImageCohortItemReceipt, type GeneralImageCohortManifest, type GeneralImageCohortManifestItem, type GeneralImageCohortReceipt, type GeneralImageCohortResultIdentity, type GeneralImageCohortStop, type GeneralImageComputeSourceBinding } from './cohortTypes';

const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v);
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const count = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const budget = { maxDepth: 16, maxNodes: 8000, maxStringCodeUnits: 140000, maxUtf8Bytes: 400000 };

/** Child request envelopes retain the general-task per-call budget ceiling. */
export function cohortChildAllowance(micros: number): number {
  if (!Number.isSafeInteger(micros) || micros < 0 || micros > 1_000_000_000) throw new Error('Invalid cohort allowance.');
  return Math.min(micros, 100_000_000);
}
export function parseGeneralImageCohortBudgets(value: unknown): GeneralImageCohortBudgets | null {
  const v = readExactDataRecord(value, { required: ['modelMicros', 'imageMicros', 'totalMicros'] });
  return v && count(v.modelMicros, 1_000_000_000) && v.modelMicros > 0 && count(v.imageMicros, 1_000_000_000) && count(v.totalMicros, 1_000_000_000) && v.totalMicros > 0 ? { modelMicros: v.modelMicros, imageMicros: v.imageMicros, totalMicros: v.totalMicros } : null;
}
export function parseGeneralImageCohortManifest(value: unknown): GeneralImageCohortManifest | null {
  try { canonicalStableJson(value, budget); } catch { return null; }
  const v = readExactDataRecord(value, { required: ['cohortId', 'items', 'method', 'goal', 'visualRequirements', 'sharePreviews', 'shareImageService', 'imageService', 'serviceContextDigest', 'routingPolicy', 'budgets'] });
  const method = v ? parseGeneralImageMethodVersion(v.method) : null;
  const routingPolicy = v ? parseGeneralImageModelRoutingPolicy(v.routingPolicy) : null;
  const budgets = v ? parseGeneralImageCohortBudgets(v.budgets) : null;
  const imageService = v?.imageService === null ? null : parseGeneralImageImageServiceDescriptor(v?.imageService);
  const items = v ? readDenseDataArray(v.items, LIMIT.maxItems) : null;
  const requirements = v ? readDenseDataArray(v.visualRequirements, 6) : null;
  if (!v || !id(v.cohortId) || !method || !routingPolicy || !budgets || !text(v.goal, 4000) || v.sharePreviews !== true || typeof v.shareImageService !== 'boolean' || !items || items.length === 0 || !requirements || requirements.length === 0 || method.definition.referenceSlots.length !== 0) return null;
  const artifact = method.definition.artifact;
  if (artifact.kind === 'composition' || (artifact.kind === 'image-service' && (artifact.target !== 'task-allowed-area' || v.shareImageService !== true || !imageService || !hash(v.serviceContextDigest))) || (artifact.kind === 'python' && (v.shareImageService !== false || v.imageService !== null || v.serviceContextDigest !== null))) return null;
  const parsedItems = items.map(item => {
    const x = readExactDataRecord(item, { required: ['itemId', 'sourcePixelDigest', 'width', 'height', 'invocation', 'invocationDigest'] });
    const invocation = x ? parseGeneralImageMethodInvocation(x.invocation) : null;
    return x && id(x.itemId) && hash(x.sourcePixelDigest) && count(x.width, LIMIT.maxPixelsPerItem) && x.width > 0 && count(x.height, LIMIT.maxPixelsPerItem) && x.height > 0 && x.width * x.height <= LIMIT.maxPixelsPerItem && invocation && invocation.referenceBindings.length === 0 && invocation.targetRegionId === undefined && validateGeneralImageMethodInvocation(method.definition, invocation, []) && hash(x.invocationDigest) ? { itemId: x.itemId, sourcePixelDigest: x.sourcePixelDigest, width: x.width, height: x.height, invocation, invocationDigest: x.invocationDigest } : null;
  });
  const parsedRequirements = requirements.map(value => { const x = readExactDataRecord(value, { required: ['id', 'text'] }); return x && id(x.id) && !x.id.startsWith('method-req-') && text(x.text, 300) ? { id: x.id, text: x.text } : null; });
  if (parsedItems.some(item => !item) || parsedRequirements.some(item => !item)) return null;
  const validItems = parsedItems as GeneralImageCohortManifestItem[]; const validRequirements = parsedRequirements as NonNullable<typeof parsedRequirements[number]>[];
  if (new Set(validItems.map(item => item.itemId)).size !== validItems.length || new Set(validItems.map(item => item.sourcePixelDigest)).size !== validItems.length || validItems.reduce((sum, item) => sum + item.width * item.height, 0) > LIMIT.maxTotalPixels || new Set(validRequirements.map(item => item.id)).size !== validRequirements.length) return null;
  return { cohortId: v.cohortId, items: validItems, method, goal: v.goal, visualRequirements: validRequirements, sharePreviews: true, shareImageService: v.shareImageService, imageService, serviceContextDigest: v.serviceContextDigest as string | null, routingPolicy, budgets };
}
export function digestGeneralImageCohortManifest(manifest: GeneralImageCohortManifest): Promise<string> { return sha256Text(canonicalStableJson(manifest, budget), { domain: 'general-image-cohort-manifest-v1' }); }
export function digestGeneralImageCohortVisualRequirements(value: GeneralImageCohortManifest['visualRequirements']): Promise<string> { return sha256Text(canonicalStableJson(value, budget), { domain: 'general-image-cohort-visual-requirements-v1' }); }
export function parseGeneralImageCohortAdmission(value: unknown): GeneralImageCohortAdmission | null {
  const v = readExactDataRecord(value, { required: ['version', 'manifest', 'manifestDigest'] }); const manifest = v ? parseGeneralImageCohortManifest(v.manifest) : null;
  return v && v.version === GENERAL_IMAGE_PROTOCOL && manifest && hash(v.manifestDigest) ? { version: GENERAL_IMAGE_PROTOCOL, manifest, manifestDigest: v.manifestDigest } : null;
}
/** Cryptographically binds every frozen value; caller still checks current worker policy and durable grant admission. */
export async function verifyGeneralImageCohortAdmission(admission: GeneralImageCohortAdmission): Promise<boolean> {
  const parsed = parseGeneralImageCohortAdmission(admission);
  const manifest = parsed?.manifest;
  if (!parsed || !manifest || await digestGeneralImageCohortManifest(manifest) !== parsed.manifestDigest || await digestGeneralImageMethodDefinition(manifest.method.definition) !== manifest.method.contentDigest) return false;
  if (manifest.imageService && await digestGeneralImageImageServiceContext(manifest.imageService) !== manifest.serviceContextDigest) return false;
  return (await Promise.all(manifest.items.map(async item => await digestGeneralImageMethodInvocation(item.invocation) === item.invocationDigest))).every(Boolean);
}
export function parseGeneralImageCohortReceipt(value: unknown): GeneralImageCohortReceipt | null {
  const v = readExactDataRecord(value, { required: ['cohortId', 'manifestDigest', 'admissionId'] });
  return v && id(v.cohortId) && hash(v.manifestDigest) && id(v.admissionId) ? { cohortId: v.cohortId, manifestDigest: v.manifestDigest, admissionId: v.admissionId } : null;
}
export function parseGeneralImageCohortItemAdmission(value: unknown): GeneralImageCohortItemAdmission | null {
  const v = readExactDataRecord(value, { required: ['version', 'cohortId', 'manifestDigest', 'admissionId', 'itemId', 'taskId', 'source'] });
  const source = v ? parseGeneralImageAsset(v.source) : null;
  return v && v.version === GENERAL_IMAGE_PROTOCOL && id(v.cohortId) && hash(v.manifestDigest) && id(v.admissionId) && id(v.itemId) && id(v.taskId) && source?.id === 'source' && source.role === 'source' && source.width * source.height <= LIMIT.maxPixelsPerItem ? { version: GENERAL_IMAGE_PROTOCOL, cohortId: v.cohortId, manifestDigest: v.manifestDigest, admissionId: v.admissionId, itemId: v.itemId, taskId: v.taskId, source } : null;
}
export function parseGeneralImageCohortItemReceipt(value: unknown): GeneralImageCohortItemReceipt | null {
  const v = readExactDataRecord(value, { required: ['cohortId', 'manifestDigest', 'admissionId', 'itemId', 'taskId', 'sourcePixelDigest', 'methodContentDigest', 'invocationDigest', 'visualRequirementsDigest', 'budgets'] });
  const budgets = v ? parseGeneralImageCohortBudgets(v.budgets) : null;
  return v && id(v.cohortId) && hash(v.manifestDigest) && id(v.admissionId) && id(v.itemId) && id(v.taskId) && hash(v.sourcePixelDigest) && hash(v.methodContentDigest) && hash(v.invocationDigest) && hash(v.visualRequirementsDigest) && budgets ? { cohortId: v.cohortId, manifestDigest: v.manifestDigest, admissionId: v.admissionId, itemId: v.itemId, taskId: v.taskId, sourcePixelDigest: v.sourcePixelDigest, methodContentDigest: v.methodContentDigest, invocationDigest: v.invocationDigest, visualRequirementsDigest: v.visualRequirementsDigest, budgets } : null;
}
export function parseGeneralImageCohortContinue(value: unknown): GeneralImageCohortContinue | null {
  const v = readExactDataRecord(value, { required: ['version', 'cohortId', 'manifestDigest', 'admissionId', 'canaryItemId', 'canaryTaskId', 'candidatePixelDigest'] });
  return v && v.version === GENERAL_IMAGE_PROTOCOL && id(v.cohortId) && hash(v.manifestDigest) && id(v.admissionId) && id(v.canaryItemId) && id(v.canaryTaskId) && hash(v.candidatePixelDigest) ? { version: GENERAL_IMAGE_PROTOCOL, cohortId: v.cohortId, manifestDigest: v.manifestDigest, admissionId: v.admissionId, canaryItemId: v.canaryItemId, canaryTaskId: v.canaryTaskId, candidatePixelDigest: v.candidatePixelDigest } : null;
}
export function parseGeneralImageCohortStop(value: unknown): GeneralImageCohortStop | null {
  const v = readExactDataRecord(value, { required: ['version', 'cohortId', 'manifestDigest', 'admissionId'] });
  return v && v.version === GENERAL_IMAGE_PROTOCOL && id(v.cohortId) && hash(v.manifestDigest) && id(v.admissionId) ? { version: GENERAL_IMAGE_PROTOCOL, cohortId: v.cohortId, manifestDigest: v.manifestDigest, admissionId: v.admissionId } : null;
}
export function parseGeneralImageComputeSourceBinding(value: unknown): GeneralImageComputeSourceBinding | null {
  const v = readExactDataRecord(value, { required: ['kind', 'cohortId', 'itemId', 'manifestDigest', 'sourcePixelDigest', 'width', 'height'] });
  return v && v.kind === 'cohort-asset' && id(v.cohortId) && id(v.itemId) && hash(v.manifestDigest) && hash(v.sourcePixelDigest) && count(v.width, LIMIT.maxPixelsPerItem) && v.width > 0 && count(v.height, LIMIT.maxPixelsPerItem) && v.height > 0 && v.width * v.height <= LIMIT.maxPixelsPerItem ? { kind: 'cohort-asset', cohortId: v.cohortId, itemId: v.itemId, manifestDigest: v.manifestDigest, sourcePixelDigest: v.sourcePixelDigest, width: v.width, height: v.height } : null;
}
export function parseGeneralImageCohortResultIdentity(value: unknown): GeneralImageCohortResultIdentity | null {
  const v = readExactDataRecord(value, { required: ['cohortId', 'itemId', 'manifestDigest', 'sourcePixelDigest', 'candidatePixelDigest', 'candidatePngDigest', 'methodContentDigest', 'invocationDigest', 'visualRequirementsDigest'], optional: ['serviceContextDigest'] });
  return v && id(v.cohortId) && id(v.itemId) && hash(v.manifestDigest) && hash(v.sourcePixelDigest) && hash(v.candidatePixelDigest) && hash(v.candidatePngDigest) && hash(v.methodContentDigest) && hash(v.invocationDigest) && hash(v.visualRequirementsDigest) && (v.serviceContextDigest === undefined || hash(v.serviceContextDigest)) ? { cohortId: v.cohortId, itemId: v.itemId, manifestDigest: v.manifestDigest, sourcePixelDigest: v.sourcePixelDigest, candidatePixelDigest: v.candidatePixelDigest, candidatePngDigest: v.candidatePngDigest, methodContentDigest: v.methodContentDigest, invocationDigest: v.invocationDigest, visualRequirementsDigest: v.visualRequirementsDigest, ...(typeof v.serviceContextDigest === 'string' ? { serviceContextDigest: v.serviceContextDigest } : {}) } : null;
}
