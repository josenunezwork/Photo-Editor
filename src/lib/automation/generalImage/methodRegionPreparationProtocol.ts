import { parseStoredGeneralImageMethodSupportSetSummary, matchesGeneralImageMethodSupportSetCapability, matchesGeneralImageMethodSupportSetSummary, digestGeneralImageMethodSupportSetKey, GENERAL_IMAGE_METHOD_SUPPORT_SET_ACCOUNTING_KEYS, GENERAL_IMAGE_METHOD_SUPPORT_SET_JSON_BUDGET } from './methodSupportSetPreparationProtocol';
export { parseGeneralImageMethodSupportSetPreparation, parseGeneralImageMethodSupportSetCapability, matchesGeneralImageMethodSupportSetCapability, renderGeneralImageMethodSupportSetGroups, generalImageMethodSupportSetBounds, parseStoredGeneralImageMethodSupportSetSummary, matchesGeneralImageMethodSupportSetSummary, digestGeneralImageMethodSupportSetKey } from './methodSupportSetPreparationProtocol';
import { GENERAL_IMAGE_METHOD_SUPPORT_SET_RECEIPT_SCHEMA as SET_RECEIPT_SCHEMA, GENERAL_IMAGE_METHOD_SUPPORT_SET_PROOF_REVISION as SET_PROOF_REVISION } from './methodSupportSetPreparationTypes';
import type { GeneralImageMethodSupportSetReceipt, GeneralImageMethodSupportSetSummary } from './methodRegionPreparationTypes';
import { parseGeneralImageMethodReferenceWitness, digestGeneralImageMethodReferenceWitness, verifyGeneralImageMethodReferenceWitness } from './methodReferenceWitness';
import type { GeneralImageMethodReferenceWitness } from './methodReferenceWitnessTypes';
import { GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA as REFERENCE_SCHEMA, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION as REFERENCE_REVISION, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_RECEIPT_SCHEMA as REFERENCE_RECEIPT_SCHEMA, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION as REFERENCE_PROOF_REVISION, type GeneralImageMethodPreparedReferenceCapability, type GeneralImageMethodPreparedReferenceSummary } from './methodRegionPreparationTypes';
import { sha256Text } from '@/lib/automation/core/digest';
import { parseGeneralImageCollectionExecutionBinding } from './collection/collectionReceiptProtocol';
import { digestGeneralImagePixels } from './pixelDigest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageAsset } from './protocol';
import { parseGeneralImageRegionResource } from './regionProtocol';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation, parseGeneralImageMethodInvocation, parseGeneralImageMethodVersion, validateGeneralImageMethodPreparationInvocation, renderGeneralImageMethodRegionQuery } from './methodProtocol';
import type { GeneralImageMethodParameter } from './methodTypes';
import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_PROOF_REVISION as PROOF_REVISION, GENERAL_IMAGE_METHOD_REGION_PREPARATION_LIMITS as LIMIT, GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION as REVISION, GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA as SCHEMA, type GeneralImageMethodRegionPreparation, type GeneralImageMethodRegionPreparationCapability, type GeneralImageMethodRegionPreparationModel, type GeneralImageMethodRegionPreparationReceipt, type GeneralImageMethodRegionPreparationRequest, type GeneralImageMethodRegionPreparationResult, type GeneralImageMethodRegionPreparationSummary, type GeneralImageMethodRegionPreparationLiveSummary } from './methodRegionPreparationTypes';

const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v);
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const revision = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9._-]{1,100}$/.test(v);
const count = (v: unknown, maximum: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= maximum;
const summaryKeys = ['methodContentDigest', 'originalInvocationDigest', 'resolvedInvocationDigest', 'sourceDigest', 'sourceSha256', 'protectionDigest', 'effectiveMaskSha256', 'model', 'completedOperations'] as const;
const accountingKeys = ['proofRevision', 'logicalOperations', 'supportOrigin', 'originPreparationId', 'supportKey'] as const;
const budget = { maxDepth: 8, maxNodes: 100, maxStringCodeUnits: 4000, maxUtf8Bytes: 12000 };

export function parseGeneralImageMethodRegionPreparationModel(value: unknown): GeneralImageMethodRegionPreparationModel | null {
  const v = readExactDataRecord(value, { required: ['modelId', 'checkpointSha256', 'executionRevision'] });
  return v && revision(v.modelId) && hash(v.checkpointSha256) && revision(v.executionRevision)
    ? Object.freeze({ modelId: v.modelId, checkpointSha256: v.checkpointSha256, executionRevision: v.executionRevision }) : null;
}
export function parseGeneralImageMethodRegionPreparation(value: unknown, parameters: readonly GeneralImageMethodParameter[]): GeneralImageMethodRegionPreparation | null {
  const v = readExactDataRecord(value, { required: ['kind', 'model', 'queryParts', 'matches', 'target'] });
  const model = v ? parseGeneralImageMethodRegionPreparationModel(v.model) : null;
  const parts = v ? readDenseDataArray(v.queryParts, LIMIT.queryParts) : null;
  if (!v || v.kind !== 'sam-text' || !model || !parts?.length || (v.matches !== 'exactly-one' && v.matches !== 'all-complete') || (v.target !== 'inside' && v.target !== 'outside')) return null;
  const queryParts = parts.map(value => {
    const literal = readExactDataRecord(value, { required: ['kind', 'text'] });
    if (literal?.kind === 'literal' && typeof literal.text === 'string' && literal.text.length <= LIMIT.queryCharacters) return Object.freeze({ kind: 'literal' as const, text: literal.text });
    const parameter = readExactDataRecord(value, { required: ['kind', 'name'] });
    return parameter?.kind === 'parameter' && id(parameter.name) && parameters.some(item => item.name === parameter.name) ? Object.freeze({ kind: 'parameter' as const, name: parameter.name }) : null;
  });
  if (queryParts.some(part => !part) || queryParts.reduce((sum, part) => sum + (part?.kind === 'literal' ? part.text.length : 0), 0) > LIMIT.queryCharacters) return null;
  return Object.freeze({ kind: 'sam-text', model, queryParts: Object.freeze(queryParts as NonNullable<typeof queryParts[number]>[]), matches: v.matches, target: v.target });
}
export function parseGeneralImageMethodRegionPreparationCapability(value: unknown): GeneralImageMethodRegionPreparationCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready', 'executionRevision', 'models'] });
  const entries = v ? readDenseDataArray(v.models, 4) : null;
  const models = entries?.map(parseGeneralImageMethodRegionPreparationModel);
  if (!v || v.version !== SCHEMA || typeof v.ready !== 'boolean' || v.executionRevision !== REVISION || !models || models.some(model => !model) || (v.ready && models.length === 0) || new Set(models.map(model => model?.modelId)).size !== models.length) return null;
  return Object.freeze({ version: SCHEMA, ready: v.ready, executionRevision: REVISION, models: Object.freeze(models as GeneralImageMethodRegionPreparationModel[]) });
}
export function matchesGeneralImageMethodRegionPreparationCapability(method: Readonly<{ schema?: string; regionPreparation?: Readonly<{ model: GeneralImageMethodRegionPreparationModel }> }>, value: unknown): boolean {
  const capability = parseGeneralImageMethodRegionPreparationCapability(value);
  const model = method.regionPreparation?.model;
  return method.schema !== 'general-image-method-v4' && method.schema !== 'general-image-method-v5' && !!model && capability?.ready === true && capability.models.some(entry => entry.modelId === model.modelId && entry.checkpointSha256 === model.checkpointSha256 && entry.executionRevision === model.executionRevision);
}

export function parseGeneralImageMethodPreparedReferenceCapability(value: unknown): GeneralImageMethodPreparedReferenceCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready', 'executionRevision', 'models'] });
  const entries = v ? readDenseDataArray(v.models, 4) : null;
  const models = entries?.map(parseGeneralImageMethodRegionPreparationModel);
  if (!v || v.version !== REFERENCE_SCHEMA || typeof v.ready !== 'boolean' || v.executionRevision !== REFERENCE_REVISION || !models || models.some(model => !model) || (v.ready && models.length === 0) || new Set(models.map(model => model?.modelId)).size !== models.length) return null;
  return Object.freeze({ version: REFERENCE_SCHEMA, ready: v.ready, executionRevision: REFERENCE_REVISION, models: Object.freeze(models as GeneralImageMethodRegionPreparationModel[]) });
}
export function matchesGeneralImageMethodPreparedReferenceCapability(method: Readonly<{ schema?: string; regionPreparation?: Readonly<{ model: GeneralImageMethodRegionPreparationModel }> }>, value: unknown): boolean {
  const capability = parseGeneralImageMethodPreparedReferenceCapability(value), model = method.regionPreparation?.model;
  return !!model && capability?.ready === true && capability.models.some(entry => entry.modelId === model.modelId && entry.checkpointSha256 === model.checkpointSha256 && entry.executionRevision === model.executionRevision);
}
export function parseStoredGeneralImageMethodRegionPreparationSummary(value: unknown): GeneralImageMethodRegionPreparationSummary | null {
  const supportSet = parseStoredGeneralImageMethodSupportSetSummary(value);
  if (supportSet) return supportSet;
  const v = readExactDataRecord(value, { required: summaryKeys, optional: [...accountingKeys, 'referenceWitness', 'referenceWitnessDigest'] });
  const model = v ? parseGeneralImageMethodRegionPreparationModel(v.model) : null;
  if (!v || !model || !hash(v.methodContentDigest) || !hash(v.originalInvocationDigest) || !hash(v.resolvedInvocationDigest) || !hash(v.sourceDigest) || !hash(v.sourceSha256) || !(v.protectionDigest === null || hash(v.protectionDigest)) || !hash(v.effectiveMaskSha256) || !count(v.completedOperations, LIMIT.operations)) return null;
  const base = { methodContentDigest: v.methodContentDigest, originalInvocationDigest: v.originalInvocationDigest, resolvedInvocationDigest: v.resolvedInvocationDigest,
    sourceDigest: v.sourceDigest, sourceSha256: v.sourceSha256, protectionDigest: v.protectionDigest, effectiveMaskSha256: v.effectiveMaskSha256, model, completedOperations: v.completedOperations };
  if (v.proofRevision !== REFERENCE_PROOF_REVISION && (v.referenceWitness !== undefined || v.referenceWitnessDigest !== undefined)) return null;
  if (v.proofRevision === REFERENCE_PROOF_REVISION) {
    const referenceWitness = parseGeneralImageMethodReferenceWitness(v.referenceWitness);
    return referenceWitness && hash(v.referenceWitnessDigest) && count(v.logicalOperations, LIMIT.operations) && v.logicalOperations > 0 && v.completedOperations === v.logicalOperations && v.supportOrigin === 'computed' && id(v.originPreparationId) && hash(v.supportKey) ? Object.freeze({ ...base, proofRevision: REFERENCE_PROOF_REVISION, logicalOperations: v.logicalOperations, supportOrigin: 'computed', originPreparationId: v.originPreparationId, supportKey: v.supportKey, referenceWitness, referenceWitnessDigest: v.referenceWitnessDigest }) : null;
  }
  if (v.proofRevision === undefined) return v.completedOperations > 0 && accountingKeys.every(key => !Object.hasOwn(v, key)) ? Object.freeze(base) : null;
  if (v.proofRevision !== PROOF_REVISION || !count(v.logicalOperations, LIMIT.operations) || v.logicalOperations < 1 || !id(v.originPreparationId) || !hash(v.supportKey)
    || (v.supportOrigin === 'computed' ? v.completedOperations !== v.logicalOperations : v.supportOrigin !== 'same-task-reuse' || v.completedOperations !== 0)) return null;
  return Object.freeze({ ...base, proofRevision: PROOF_REVISION, logicalOperations: v.logicalOperations, supportOrigin: v.supportOrigin as 'computed' | 'same-task-reuse', originPreparationId: v.originPreparationId, supportKey: v.supportKey });
}
export function parseGeneralImageMethodRegionPreparationSummary(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageMethodRegionPreparationSummary | null {
  const summary = parseStoredGeneralImageMethodRegionPreparationSummary(value);
  return summary && (summary.proofRevision !== REFERENCE_PROOF_REVISION || matchesGeneralImageMethodPreparedReferenceCapability({ regionPreparation: { model: summary.model } }, preparedReferenceCapability))
    && (summary.proofRevision !== SET_PROOF_REVISION || matchesGeneralImageMethodSupportSetCapability({ schema: 'general-image-method-v5', regionPreparation: { model: summary.model } }, supportSetCapability)) ? summary : null;
}
export function parseGeneralImageMethodRegionPreparationReceipt(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageMethodRegionPreparationReceipt | null {
  const set = readExactDataRecord(value, { required: [...summaryKeys, ...GENERAL_IMAGE_METHOD_SUPPORT_SET_ACCOUNTING_KEYS, 'schema', 'preparationId', 'taskId', 'intentEpoch', 'targetRegionId', 'registryId'] });
  if (set?.schema === SET_RECEIPT_SCHEMA) {
    const summary = parseGeneralImageMethodRegionPreparationSummary(Object.fromEntries([...summaryKeys, ...GENERAL_IMAGE_METHOD_SUPPORT_SET_ACCOUNTING_KEYS].map(key => [key, set[key]])), undefined, supportSetCapability);
    if (summary?.proofRevision !== SET_PROOF_REVISION || !id(set.preparationId) || !id(set.taskId) || !count(set.intentEpoch, Number.MAX_SAFE_INTEGER) || !id(set.targetRegionId) || !id(set.registryId)
      || set.targetRegionId !== summary.supportRegion.id || (summary.supportOrigin === 'computed' ? summary.originPreparationId !== set.preparationId : summary.originPreparationId === set.preparationId)) return null;
    return Object.freeze({ ...summary, schema: SET_RECEIPT_SCHEMA, preparationId: set.preparationId, taskId: set.taskId, intentEpoch: set.intentEpoch, targetRegionId: set.targetRegionId, registryId: set.registryId });
  }
  const v = readExactDataRecord(value, { required: [...summaryKeys, ...accountingKeys, 'schema', 'preparationId', 'taskId', 'intentEpoch', 'targetRegionId', 'registryId'], optional: ['referenceWitness', 'referenceWitnessDigest'] });
  if (!v || (v.schema !== SCHEMA && v.schema !== REFERENCE_RECEIPT_SCHEMA) || !id(v.preparationId) || !id(v.taskId) || !count(v.intentEpoch, Number.MAX_SAFE_INTEGER) || !id(v.targetRegionId) || !id(v.registryId)) return null;
  const summary = parseGeneralImageMethodRegionPreparationSummary({ ...Object.fromEntries([...summaryKeys, ...accountingKeys].map(key => [key, v[key]])), ...(v.referenceWitness === undefined ? {} : { referenceWitness: v.referenceWitness, referenceWitnessDigest: v.referenceWitnessDigest }) }, preparedReferenceCapability);
  if ((v.schema === REFERENCE_RECEIPT_SCHEMA) !== (summary?.proofRevision === REFERENCE_PROOF_REVISION)) return null;
  if (!summary?.proofRevision || (summary.supportOrigin === 'computed' ? summary.originPreparationId !== v.preparationId : summary.originPreparationId === v.preparationId)) return null;
  return Object.freeze({ ...summary, schema: v.schema, preparationId: v.preparationId, taskId: v.taskId, intentEpoch: v.intentEpoch, targetRegionId: v.targetRegionId, registryId: v.registryId }) as GeneralImageMethodRegionPreparationReceipt;
}
export function summarizeGeneralImageMethodRegionPreparation(receipt: GeneralImageMethodRegionPreparationReceipt, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageMethodRegionPreparationLiveSummary | GeneralImageMethodPreparedReferenceSummary | GeneralImageMethodSupportSetSummary {
  const parsed = parseGeneralImageMethodRegionPreparationReceipt(receipt, preparedReferenceCapability, supportSetCapability);
  if (!parsed) throw new Error('Invalid method region preparation receipt.');
  if (parsed.proofRevision === SET_PROOF_REVISION) {
    const summary = parseGeneralImageMethodRegionPreparationSummary(Object.fromEntries([...summaryKeys, ...GENERAL_IMAGE_METHOD_SUPPORT_SET_ACCOUNTING_KEYS].map(key => [key, parsed[key]])), undefined, supportSetCapability);
    if (summary?.proofRevision !== SET_PROOF_REVISION) throw new Error('Invalid support-set summary.');
    return summary;
  }
  const summary = parseGeneralImageMethodRegionPreparationSummary({ ...Object.fromEntries([...summaryKeys, ...accountingKeys].map(key => [key, parsed[key]])), ...(parsed.referenceWitness === undefined ? {} : { referenceWitness: parsed.referenceWitness, referenceWitnessDigest: parsed.referenceWitnessDigest }) }, preparedReferenceCapability);
  if (!summary?.proofRevision) throw new Error('Invalid method region preparation summary.');
  return summary;
}
const issued = new WeakMap<object, string>();
/** The host issues this identity only after its independent preparation checks; parsing JSON never issues it. */
export function issueGeneralImageMethodRegionPreparationSummary(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageMethodRegionPreparationSummary | null {
  const parsed = parseGeneralImageMethodRegionPreparationSummary(value, preparedReferenceCapability, supportSetCapability);
  if (!parsed?.proofRevision) return null;
  issued.set(parsed, canonicalStableJson(parsed, parsed.proofRevision === SET_PROOF_REVISION ? GENERAL_IMAGE_METHOD_SUPPORT_SET_JSON_BUDGET : budget));
  return parsed;
}
export function isIssuedGeneralImageMethodRegionPreparationSummary(value: unknown): value is GeneralImageMethodRegionPreparationSummary {
  if (!value || typeof value !== 'object') return false;
  const snapshot = issued.get(value);
  try { return snapshot !== undefined && canonicalStableJson(value, parseStoredGeneralImageMethodSupportSetSummary(value) ? GENERAL_IMAGE_METHOD_SUPPORT_SET_JSON_BUDGET : budget) === snapshot; } catch { return false; }
}
export function parseGeneralImageMethodRegionPreparationRequest(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageMethodRegionPreparationRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'source', 'protectionMask', 'method', 'invocation', 'invocationDigest'], optional: ['cohortBinding', 'collectionBinding', 'referencePreparation'] });
  const source = v ? parseGeneralImageAsset(v.source) : null;
  const protectionMask = v?.protectionMask === null ? null : parseGeneralImageAsset(v?.protectionMask);
  const method = v ? parseGeneralImageMethodVersion(v.method, preparedReferenceCapability, supportSetCapability) : null;
  const invocation = v ? parseGeneralImageMethodInvocation(v.invocation) : null;
  const cohort = v?.cohortBinding === undefined ? null : readExactDataRecord(v.cohortBinding, { required: ['cohortId', 'itemId', 'manifestDigest', 'admissionId'] });
  const collectionBinding = v?.collectionBinding === undefined ? null : parseGeneralImageCollectionExecutionBinding(v.collectionBinding);
  const referenceRaw = v?.referencePreparation === undefined ? null : readExactDataRecord(v.referencePreparation, { required: ['kind'], optional: ['reference', 'referenceSetDigest'] });
  const reference = referenceRaw?.kind === 'task-reference' ? parseGeneralImageAsset(referenceRaw.reference) : null;
  const v4 = method?.definition.schema === 'general-image-method-v4';
  if (method?.definition.schema === 'general-image-method-v5' && (v?.cohortBinding !== undefined || v?.collectionBinding !== undefined || v?.referencePreparation !== undefined)) return null;
  const referencePreparation = v4 && referenceRaw ? referenceRaw.kind === 'task-reference' && reference && reference.role === 'reference' && reference.width * reference.height <= 2_000_000 && referenceRaw.referenceSetDigest === undefined && v?.collectionBinding === undefined && v?.cohortBinding === undefined
    ? { kind: 'task-reference' as const, reference } : referenceRaw.kind === 'collection-reference' && hash(referenceRaw.referenceSetDigest) && referenceRaw.reference === undefined && collectionBinding?.referenceSetDigest === referenceRaw.referenceSetDigest && v?.cohortBinding === undefined ? { kind: 'collection-reference' as const, referenceSetDigest: referenceRaw.referenceSetDigest } : null : null;
  if (v4 ? !referencePreparation || invocation?.referenceBindings.length !== 1 || reference && invocation.referenceBindings[0]?.assetId !== reference.id || referencePreparation?.kind === 'collection-reference' && invocation?.referenceBindings[0]?.assetId !== 'collection-reference' : v?.referencePreparation !== undefined || collectionBinding?.referenceSetDigest !== undefined) return null;
  if (v4 && reference && source && (reference.id === source.id || source.width * source.height + reference.width * reference.height + (protectionMask ? protectionMask.width * protectionMask.height : 0) > 8_388_608)) return null;
  const referenceAssets = reference ? [reference] : v4 && invocation ? invocation.referenceBindings.map(binding => ({ id: binding.assetId, name: 'Reference', role: 'reference' as const, width: 1, height: 1 })) : [];
  if (v?.collectionBinding !== undefined && (!collectionBinding || v.cohortBinding !== undefined || protectionMask !== null || v.intentEpoch !== 0 || source?.id !== 'source' || source.name !== 'Source')) return null;
  if (!v || v.version !== 'general-image-v14' || !id(v.taskId) || !count(v.intentEpoch, Number.MAX_SAFE_INTEGER) || !source || source.role !== 'source' || !method || !invocation || !hash(v.invocationDigest) || !validateGeneralImageMethodPreparationInvocation(method.definition, invocation, referenceAssets)
    || (v.protectionMask !== null && (!protectionMask || protectionMask.role !== 'mask' || protectionMask.width !== source.width || protectionMask.height !== source.height))
    || (v.cohortBinding !== undefined && (!cohort || !id(cohort.cohortId) || !id(cohort.itemId) || !hash(cohort.manifestDigest) || !id(cohort.admissionId) || source.id !== 'source' || protectionMask !== null || v.intentEpoch !== 0))) return null;
  return { version: 'general-image-v14', taskId: v.taskId, intentEpoch: v.intentEpoch, source, protectionMask, method, invocation, invocationDigest: v.invocationDigest, ...(referencePreparation ? { referencePreparation } : {}), ...(collectionBinding ? { collectionBinding } : {}),
    ...(cohort ? { cohortBinding: { cohortId: cohort.cohortId as string, itemId: cohort.itemId as string, manifestDigest: cohort.manifestDigest as string, admissionId: cohort.admissionId as string } } : {}) };
}
export async function verifyGeneralImageMethodRegionPreparationRequest(value: GeneralImageMethodRegionPreparationRequest, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): Promise<boolean> {
  const parsed = parseGeneralImageMethodRegionPreparationRequest(value, preparedReferenceCapability, supportSetCapability);
  return parsed !== null && await digestGeneralImageMethodDefinition(parsed.method.definition) === parsed.method.contentDigest && await digestGeneralImageMethodInvocation(parsed.invocation) === parsed.invocationDigest;
}
export function parseGeneralImageMethodRegionPreparationResult(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageMethodRegionPreparationResult | null {
  const v = readExactDataRecord(value, { required: ['receipt', 'invocation', 'region', 'effectiveMask'] });
  const receipt = v ? parseGeneralImageMethodRegionPreparationReceipt(v.receipt, preparedReferenceCapability, supportSetCapability) : null;
  const invocation = v ? parseGeneralImageMethodInvocation(v.invocation) : null;
  const region = v ? parseGeneralImageRegionResource(v.region) : null;
  const effectiveMask = v ? parseGeneralImageAsset(v.effectiveMask) : null;
  if (!receipt || !invocation || !region || !effectiveMask || effectiveMask.id !== 'mask' || effectiveMask.role !== 'mask' || effectiveMask.width !== region.width || effectiveMask.height !== region.height || (receipt.proofRevision === REFERENCE_PROOF_REVISION ? invocation.referenceBindings.length !== 1 || invocation.referenceBindings[0]?.name !== receipt.referenceWitness.slotName : invocation.referenceBindings.length !== 0) || invocation.targetRegionId !== receipt.targetRegionId
    || region.id !== receipt.targetRegionId || region.taskId !== receipt.taskId || region.intentEpoch !== receipt.intentEpoch || region.sourceSha256 !== receipt.sourceSha256) return null;
  if (receipt.proofRevision === SET_PROOF_REVISION) {
    const group = receipt.groups[0]!;
    const parents = receipt.target === 'outside' ? [receipt.combinedRegion.id] : receipt.groups.length > 1 ? receipt.groups.map(group => group.region.id) : group.nativeRegions.length > 1 ? group.nativeRegions.map(native => native.id) : [];
    const derived = parents.length > 0;
    if (region.version !== receipt.supportRegion.version || region.maskSha256 !== receipt.supportRegion.maskSha256
      || canonicalStableJson(region.parentIds, GENERAL_IMAGE_METHOD_SUPPORT_SET_JSON_BUDGET) !== canonicalStableJson(parents, GENERAL_IMAGE_METHOD_SUPPORT_SET_JSON_BUDGET)
      || (derived ? region.provenance !== 'derived' : region.provenance !== 'model' || region.modelId !== receipt.model.modelId || region.checkpointSha256 !== receipt.model.checkpointSha256)) return null;
  }
  return { receipt, invocation, region, effectiveMask };
}

/** Hash agreement is necessary data validation; only the host and worker issuers supply authority. */
export async function verifyGeneralImageMethodRegionPreparationResult(request: GeneralImageMethodRegionPreparationRequest, value: GeneralImageMethodRegionPreparationResult, options: Readonly<{ capability?: unknown; supportSetCapability?: unknown; reference?: import('./types').GeneralImageAsset }> = {}): Promise<boolean> {
  const parsed = parseGeneralImageMethodRegionPreparationResult(value, options.capability, options.supportSetCapability);
  if (!parsed || !await verifyGeneralImageMethodRegionPreparationRequest(request, options.capability, options.supportSetCapability)) return false;
  const receipt = parsed.receipt;
  if (receipt.supportOrigin === 'same-task-reuse' && (request.cohortBinding !== undefined || request.collectionBinding !== undefined)) return false;
  if (receipt.taskId !== request.taskId || receipt.intentEpoch !== request.intentEpoch || receipt.methodContentDigest !== request.method.contentDigest || receipt.originalInvocationDigest !== request.invocationDigest
    || parsed.region.sourceAssetId !== request.source.id || parsed.region.width !== request.source.width || parsed.region.height !== request.source.height || (request.method.definition.schema !== 'general-image-method-v3' && request.method.definition.schema !== 'general-image-method-v4' && request.method.definition.schema !== 'general-image-method-v5')
    || canonicalStableJson(receipt.model, budget) !== canonicalStableJson(request.method.definition.regionPreparation.model, budget)) return false;
  const v4 = request.method.definition.schema === 'general-image-method-v4';
  if (v4 !== (receipt.proofRevision === REFERENCE_PROOF_REVISION) || (request.method.definition.schema === 'general-image-method-v5') !== (receipt.proofRevision === SET_PROOF_REVISION)) return false;
  if (receipt.proofRevision === SET_PROOF_REVISION && !matchesGeneralImageMethodSupportSetSummary(request.method.definition, receiptSummary(receipt), request.invocation)) return false;
  const reference = request.referencePreparation?.kind === 'task-reference' ? request.referencePreparation.reference : options.reference;
  if (v4 && (!receipt.referenceWitness || !reference || reference.id !== request.invocation.referenceBindings[0]?.assetId || receipt.referenceWitness.slotName !== request.method.definition.referenceSlots[0]?.name || !await verifyGeneralImageMethodReferenceWitness(receipt.referenceWitness, reference) || await digestGeneralImageMethodReferenceWitness(receipt.referenceWitness) !== receipt.referenceWitnessDigest)) return false;
  const original = { parameters: parsed.invocation.parameters, referenceBindings: parsed.invocation.referenceBindings };
  const [originalDigest, resolvedDigest, sourceDigest, protectionDigest, effectiveMaskDigest] = await Promise.all([
    digestGeneralImageMethodInvocation(original), digestGeneralImageMethodInvocation(parsed.invocation), digestGeneralImagePixels(request.source),
    request.protectionMask ? digestGeneralImagePixels(request.protectionMask) : Promise.resolve(null), digestGeneralImagePixels(parsed.effectiveMask),
  ]);
  return receipt.supportKey === (receipt.proofRevision === SET_PROOF_REVISION ? await digestGeneralImageMethodSupportSetKey(request, receipt.registryId, options.supportSetCapability) : receipt.proofRevision === REFERENCE_PROOF_REVISION ? await digestGeneralImagePreparedReferenceSupportKey(request, receipt.registryId, receipt.referenceWitness, options.capability) : await digestGeneralImageMethodRegionPreparationSupportKey(request, receipt.registryId)) && originalDigest === receipt.originalInvocationDigest && resolvedDigest === receipt.resolvedInvocationDigest && sourceDigest === receipt.sourceDigest && sourceDigest === receipt.sourceSha256
    && protectionDigest === receipt.protectionDigest && effectiveMaskDigest === receipt.effectiveMaskSha256;
}

/** Appearance values outside the rendered query cannot change this exact same-task support identity. */
export async function digestGeneralImageMethodRegionPreparationSupportKey(request: GeneralImageMethodRegionPreparationRequest, registryId: string): Promise<string> {
  const parsed = parseGeneralImageMethodRegionPreparationRequest(request);
  if (!parsed || !id(registryId) || !await verifyGeneralImageMethodRegionPreparationRequest(parsed) || parsed.method.definition.schema !== 'general-image-method-v3') throw new Error('Invalid method support identity.');
  const recipe = parsed.method.definition.regionPreparation;
  const query = renderGeneralImageMethodRegionQuery(parsed.method.definition, parsed.invocation);
  const [sourceSha256, protectionDigest] = await Promise.all([digestGeneralImagePixels(parsed.source), parsed.protectionMask ? digestGeneralImagePixels(parsed.protectionMask) : Promise.resolve(null)]);
  return sha256Text(canonicalStableJson({ registryId, taskId: parsed.taskId, intentEpoch: parsed.intentEpoch,
    source: { assetId: parsed.source.id, width: parsed.source.width, height: parsed.source.height, sourceSha256 }, protectionDigest, methodContentDigest: parsed.method.contentDigest,
    model: recipe.model, query, matches: recipe.matches, target: recipe.target, ...(parsed.cohortBinding ? { cohortBinding: parsed.cohortBinding } : {}), ...(parsed.collectionBinding ? { collectionBinding: parsed.collectionBinding } : {}) }, budget), { domain: 'general-image-method-support-key-v1' });
}

export async function digestGeneralImagePreparedReferenceSupportKey(request: GeneralImageMethodRegionPreparationRequest, registryId: string, referenceWitness: GeneralImageMethodReferenceWitness, capability: unknown): Promise<string> {
  const parsed = parseGeneralImageMethodRegionPreparationRequest(request, capability), witness = parseGeneralImageMethodReferenceWitness(referenceWitness);
  if (!parsed || !id(registryId) || !witness || parsed.method.definition.schema !== 'general-image-method-v4' || witness.slotName !== parsed.method.definition.referenceSlots[0]?.name || !await verifyGeneralImageMethodRegionPreparationRequest(parsed, capability)) throw new Error('Invalid prepared reference support identity.');
  const recipe = parsed.method.definition.regionPreparation;
  const referenceAssets = parsed.invocation.referenceBindings.map(binding => ({ id: binding.assetId, name: 'Reference', role: 'reference' as const, width: witness.width, height: witness.height }));
  return sha256Text(canonicalStableJson({ registryId, taskId: parsed.taskId, intentEpoch: parsed.intentEpoch, methodContentDigest: parsed.method.contentDigest, originalInvocationDigest: parsed.invocationDigest,
    source: { assetId: parsed.source.id, width: parsed.source.width, height: parsed.source.height, sourceSha256: await digestGeneralImagePixels(parsed.source) }, protectionDigest: parsed.protectionMask ? await digestGeneralImagePixels(parsed.protectionMask) : null,
    model: recipe.model, query: renderGeneralImageMethodRegionQuery(parsed.method.definition, parsed.invocation, referenceAssets), matches: recipe.matches, target: recipe.target, referenceWitnessDigest: await digestGeneralImageMethodReferenceWitness(witness),
    ...(parsed.collectionBinding ? { collectionBinding: parsed.collectionBinding } : {}) }, budget), { domain: 'general-image-method-prepared-reference-support-v1' });
}

function receiptSummary(receipt: GeneralImageMethodSupportSetReceipt): unknown {
  return Object.fromEntries([...summaryKeys, ...GENERAL_IMAGE_METHOD_SUPPORT_SET_ACCOUNTING_KEYS].map(key => [key, receipt[key]]));
}
