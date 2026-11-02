import { digestGeneralImageCohortSelectionSheet } from './cohortSelectionProtocol';
import { parseGeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationProtocol';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from './methodProtocol';
import { digestGeneralImageImageServiceContext } from './imageServiceContext';
import { parseGeneralImageModelRoutingPolicy } from './modelRouting';
import { parseGeneralImageAsset } from './protocol';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import { COHORT_MANIFEST_JSON_BUDGET, parseCohortManifestShape, parseGeneralImageCohortBudgets } from './cohortManifestShape';
import { GENERAL_IMAGE_COHORT_LIMITS as LIMIT, type GeneralImageCohortContinue, type GeneralImageCohortAdmission, type GeneralImageCohortItemAdmission, type GeneralImageCohortItemReceipt, type GeneralImageCohortManifest, type GeneralImageStoredCohortManifest, type GeneralImageCohortReceipt, type GeneralImageCohortResultIdentity, type GeneralImageCohortStop, type GeneralImageComputeSourceBinding } from './cohortTypes';

const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v);
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const count = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;

/** Child request envelopes retain the general-task per-call budget ceiling. */
export function cohortChildAllowance(micros: number): number {
  if (!Number.isSafeInteger(micros) || micros < 0 || micros > 1_000_000_000) throw new Error('Invalid cohort allowance.');
  return Math.min(micros, 100_000_000);
}
export function parseGeneralImageCohortManifest(value: unknown): GeneralImageCohortManifest | null {
  return parseCohortManifestShape(value, parseGeneralImageModelRoutingPolicy);
}
export { parseGeneralImageCohortBudgets } from './cohortManifestShape';
/** Read the shared budget at call time because manifest shape and selection parsing form a module cycle. */
export function digestGeneralImageCohortManifest(manifest: GeneralImageStoredCohortManifest): Promise<string> { return sha256Text(canonicalStableJson(manifest, COHORT_MANIFEST_JSON_BUDGET), { domain: 'general-image-cohort-manifest-v1' }); }
export function digestGeneralImageCohortVisualRequirements(value: GeneralImageCohortManifest['visualRequirements']): Promise<string> { return sha256Text(canonicalStableJson(value, COHORT_MANIFEST_JSON_BUDGET), { domain: 'general-image-cohort-visual-requirements-v1' }); }
export function parseGeneralImageCohortAdmission(value: unknown): GeneralImageCohortAdmission | null {
  const v = readExactDataRecord(value, { required: ['version', 'manifest', 'manifestDigest'] }); const manifest = v ? parseGeneralImageCohortManifest(v.manifest) : null;
  return v && v.version === GENERAL_IMAGE_PROTOCOL && manifest && hash(v.manifestDigest) ? { version: GENERAL_IMAGE_PROTOCOL, manifest, manifestDigest: v.manifestDigest } : null;
}
/** Cryptographically binds every frozen value; caller still checks current worker policy and durable grant admission. */
export async function verifyGeneralImageCohortAdmission(admission: GeneralImageCohortAdmission): Promise<boolean> {
  const parsed = parseGeneralImageCohortAdmission(admission);
  const manifest = parsed?.manifest;
  if (!parsed || !manifest || await digestGeneralImageCohortManifest(manifest) !== parsed.manifestDigest || await digestGeneralImageMethodDefinition(manifest.method.definition) !== manifest.method.contentDigest) return false;
  if (manifest.canarySelectionPolicy?.kind === 'representative' && await digestGeneralImageCohortSelectionSheet(manifest.canarySelectionPolicy.sheet) !== manifest.canarySelectionPolicy.sheetDigest) return false;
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
  const v = readExactDataRecord(value, { required: ['cohortId', 'itemId', 'manifestDigest', 'sourcePixelDigest', 'candidatePixelDigest', 'candidatePngDigest', 'methodContentDigest', 'invocationDigest', 'visualRequirementsDigest'], optional: ['serviceContextDigest', 'preparation'] });
  const preparation = v?.preparation === undefined ? null : parseGeneralImageMethodRegionPreparationSummary(v.preparation);
  if (v?.preparation !== undefined && (!preparation || preparation.methodContentDigest !== v.methodContentDigest || preparation.originalInvocationDigest !== v.invocationDigest || preparation.sourceDigest !== v.sourcePixelDigest)) return null;
  return v && id(v.cohortId) && id(v.itemId) && hash(v.manifestDigest) && hash(v.sourcePixelDigest) && hash(v.candidatePixelDigest) && hash(v.candidatePngDigest) && hash(v.methodContentDigest) && hash(v.invocationDigest) && hash(v.visualRequirementsDigest) && (v.serviceContextDigest === undefined || hash(v.serviceContextDigest)) ? { cohortId: v.cohortId, itemId: v.itemId, manifestDigest: v.manifestDigest, sourcePixelDigest: v.sourcePixelDigest, candidatePixelDigest: v.candidatePixelDigest, candidatePngDigest: v.candidatePngDigest, methodContentDigest: v.methodContentDigest, invocationDigest: v.invocationDigest, visualRequirementsDigest: v.visualRequirementsDigest, ...(typeof v.serviceContextDigest === 'string' ? { serviceContextDigest: v.serviceContextDigest } : {}), ...(preparation ? { preparation } : {}) } : null;
}
