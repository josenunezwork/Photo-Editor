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
export function matchesGeneralImageMethodRegionPreparationCapability(method: Readonly<{ regionPreparation?: GeneralImageMethodRegionPreparation }>, value: unknown): boolean {
  const capability = parseGeneralImageMethodRegionPreparationCapability(value);
  const model = method.regionPreparation?.model;
  return !!model && capability?.ready === true && capability.models.some(entry => entry.modelId === model.modelId && entry.checkpointSha256 === model.checkpointSha256 && entry.executionRevision === model.executionRevision);
}
export function parseGeneralImageMethodRegionPreparationSummary(value: unknown): GeneralImageMethodRegionPreparationSummary | null {
  const v = readExactDataRecord(value, { required: summaryKeys, optional: accountingKeys });
  const model = v ? parseGeneralImageMethodRegionPreparationModel(v.model) : null;
  if (!v || !model || !hash(v.methodContentDigest) || !hash(v.originalInvocationDigest) || !hash(v.resolvedInvocationDigest) || !hash(v.sourceDigest) || !hash(v.sourceSha256) || !(v.protectionDigest === null || hash(v.protectionDigest)) || !hash(v.effectiveMaskSha256) || !count(v.completedOperations, LIMIT.operations)) return null;
  const base = { methodContentDigest: v.methodContentDigest, originalInvocationDigest: v.originalInvocationDigest, resolvedInvocationDigest: v.resolvedInvocationDigest,
    sourceDigest: v.sourceDigest, sourceSha256: v.sourceSha256, protectionDigest: v.protectionDigest, effectiveMaskSha256: v.effectiveMaskSha256, model, completedOperations: v.completedOperations };
  if (v.proofRevision === undefined) return v.completedOperations > 0 && accountingKeys.every(key => !Object.hasOwn(v, key)) ? Object.freeze(base) : null;
  if (v.proofRevision !== PROOF_REVISION || !count(v.logicalOperations, LIMIT.operations) || v.logicalOperations < 1 || !id(v.originPreparationId) || !hash(v.supportKey)
    || (v.supportOrigin === 'computed' ? v.completedOperations !== v.logicalOperations : v.supportOrigin !== 'same-task-reuse' || v.completedOperations !== 0)) return null;
  return Object.freeze({ ...base, proofRevision: PROOF_REVISION, logicalOperations: v.logicalOperations, supportOrigin: v.supportOrigin as 'computed' | 'same-task-reuse', originPreparationId: v.originPreparationId, supportKey: v.supportKey });
}
export function parseGeneralImageMethodRegionPreparationReceipt(value: unknown): GeneralImageMethodRegionPreparationReceipt | null {
  const v = readExactDataRecord(value, { required: [...summaryKeys, ...accountingKeys, 'schema', 'preparationId', 'taskId', 'intentEpoch', 'targetRegionId', 'registryId'] });
  if (!v || v.schema !== SCHEMA || !id(v.preparationId) || !id(v.taskId) || !count(v.intentEpoch, Number.MAX_SAFE_INTEGER) || !id(v.targetRegionId) || !id(v.registryId)) return null;
  const summary = parseGeneralImageMethodRegionPreparationSummary(Object.fromEntries([...summaryKeys, ...accountingKeys].map(key => [key, v[key]])));
  if (!summary?.proofRevision || (summary.supportOrigin === 'computed' ? summary.originPreparationId !== v.preparationId : summary.originPreparationId === v.preparationId)) return null;
  return Object.freeze({ ...summary, schema: SCHEMA, preparationId: v.preparationId, taskId: v.taskId, intentEpoch: v.intentEpoch, targetRegionId: v.targetRegionId, registryId: v.registryId });
}
export function summarizeGeneralImageMethodRegionPreparation(receipt: GeneralImageMethodRegionPreparationReceipt): GeneralImageMethodRegionPreparationLiveSummary {
  const parsed = parseGeneralImageMethodRegionPreparationReceipt(receipt);
  if (!parsed) throw new Error('Invalid method region preparation receipt.');
  const summary = parseGeneralImageMethodRegionPreparationSummary(Object.fromEntries([...summaryKeys, ...accountingKeys].map(key => [key, parsed[key]])));
  if (!summary?.proofRevision) throw new Error('Invalid method region preparation summary.');
  return summary;
}
const issued = new WeakMap<object, string>();
/** The host issues this identity only after its independent preparation checks; parsing JSON never issues it. */
export function issueGeneralImageMethodRegionPreparationSummary(value: unknown): GeneralImageMethodRegionPreparationSummary | null {
  const parsed = parseGeneralImageMethodRegionPreparationSummary(value);
  if (!parsed?.proofRevision) return null;
  issued.set(parsed, canonicalStableJson(parsed, budget));
  return parsed;
}
export function isIssuedGeneralImageMethodRegionPreparationSummary(value: unknown): value is GeneralImageMethodRegionPreparationSummary {
  if (!value || typeof value !== 'object') return false;
  const snapshot = issued.get(value);
  try { return snapshot !== undefined && canonicalStableJson(value, budget) === snapshot; } catch { return false; }
}
export function parseGeneralImageMethodRegionPreparationRequest(value: unknown): GeneralImageMethodRegionPreparationRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'source', 'protectionMask', 'method', 'invocation', 'invocationDigest'], optional: ['cohortBinding', 'collectionBinding'] });
  const source = v ? parseGeneralImageAsset(v.source) : null;
  const protectionMask = v?.protectionMask === null ? null : parseGeneralImageAsset(v?.protectionMask);
  const method = v ? parseGeneralImageMethodVersion(v.method) : null;
  const invocation = v ? parseGeneralImageMethodInvocation(v.invocation) : null;
  const cohort = v?.cohortBinding === undefined ? null : readExactDataRecord(v.cohortBinding, { required: ['cohortId', 'itemId', 'manifestDigest', 'admissionId'] });
  const collectionBinding = v?.collectionBinding === undefined ? null : parseGeneralImageCollectionExecutionBinding(v.collectionBinding);
  if (v?.collectionBinding !== undefined && (!collectionBinding || v.cohortBinding !== undefined || protectionMask !== null || v.intentEpoch !== 0 || source?.id !== 'source' || source.name !== 'Source')) return null;
  if (!v || v.version !== 'general-image-v13' || !id(v.taskId) || !count(v.intentEpoch, Number.MAX_SAFE_INTEGER) || !source || source.role !== 'source' || !method || !invocation || !hash(v.invocationDigest) || !validateGeneralImageMethodPreparationInvocation(method.definition, invocation)
    || (v.protectionMask !== null && (!protectionMask || protectionMask.role !== 'mask' || protectionMask.width !== source.width || protectionMask.height !== source.height))
    || (v.cohortBinding !== undefined && (!cohort || !id(cohort.cohortId) || !id(cohort.itemId) || !hash(cohort.manifestDigest) || !id(cohort.admissionId) || source.id !== 'source' || protectionMask !== null || v.intentEpoch !== 0))) return null;
  return { version: 'general-image-v13', taskId: v.taskId, intentEpoch: v.intentEpoch, source, protectionMask, method, invocation, invocationDigest: v.invocationDigest, ...(collectionBinding ? { collectionBinding } : {}),
    ...(cohort ? { cohortBinding: { cohortId: cohort.cohortId as string, itemId: cohort.itemId as string, manifestDigest: cohort.manifestDigest as string, admissionId: cohort.admissionId as string } } : {}) };
}
export async function verifyGeneralImageMethodRegionPreparationRequest(value: GeneralImageMethodRegionPreparationRequest): Promise<boolean> {
  const parsed = parseGeneralImageMethodRegionPreparationRequest(value);
  return parsed !== null && await digestGeneralImageMethodDefinition(parsed.method.definition) === parsed.method.contentDigest && await digestGeneralImageMethodInvocation(parsed.invocation) === parsed.invocationDigest;
}
export function parseGeneralImageMethodRegionPreparationResult(value: unknown): GeneralImageMethodRegionPreparationResult | null {
  const v = readExactDataRecord(value, { required: ['receipt', 'invocation', 'region', 'effectiveMask'] });
  const receipt = v ? parseGeneralImageMethodRegionPreparationReceipt(v.receipt) : null;
  const invocation = v ? parseGeneralImageMethodInvocation(v.invocation) : null;
  const region = v ? parseGeneralImageRegionResource(v.region) : null;
  const effectiveMask = v ? parseGeneralImageAsset(v.effectiveMask) : null;
  if (!receipt || !invocation || !region || !effectiveMask || effectiveMask.id !== 'mask' || effectiveMask.role !== 'mask' || effectiveMask.width !== region.width || effectiveMask.height !== region.height || invocation.referenceBindings.length !== 0 || invocation.targetRegionId !== receipt.targetRegionId
    || region.id !== receipt.targetRegionId || region.taskId !== receipt.taskId || region.intentEpoch !== receipt.intentEpoch || region.sourceSha256 !== receipt.sourceSha256) return null;
  return { receipt, invocation, region, effectiveMask };
}

/** Hash agreement is necessary data validation; only the host and worker issuers supply authority. */
export async function verifyGeneralImageMethodRegionPreparationResult(request: GeneralImageMethodRegionPreparationRequest, value: GeneralImageMethodRegionPreparationResult): Promise<boolean> {
  const parsed = parseGeneralImageMethodRegionPreparationResult(value);
  if (!parsed || !await verifyGeneralImageMethodRegionPreparationRequest(request)) return false;
  const receipt = parsed.receipt;
  if (receipt.supportOrigin === 'same-task-reuse' && (request.cohortBinding !== undefined || request.collectionBinding !== undefined)) return false;
  if (receipt.taskId !== request.taskId || receipt.intentEpoch !== request.intentEpoch || receipt.methodContentDigest !== request.method.contentDigest || receipt.originalInvocationDigest !== request.invocationDigest
    || parsed.region.sourceAssetId !== request.source.id || parsed.region.width !== request.source.width || parsed.region.height !== request.source.height || request.method.definition.schema !== 'general-image-method-v3'
    || canonicalStableJson(receipt.model, budget) !== canonicalStableJson(request.method.definition.regionPreparation.model, budget)) return false;
  const original = { parameters: parsed.invocation.parameters, referenceBindings: parsed.invocation.referenceBindings };
  const [originalDigest, resolvedDigest, sourceDigest, protectionDigest, effectiveMaskDigest] = await Promise.all([
    digestGeneralImageMethodInvocation(original), digestGeneralImageMethodInvocation(parsed.invocation), digestGeneralImagePixels(request.source),
    request.protectionMask ? digestGeneralImagePixels(request.protectionMask) : Promise.resolve(null), digestGeneralImagePixels(parsed.effectiveMask),
  ]);
  return receipt.supportKey === await digestGeneralImageMethodRegionPreparationSupportKey(request, receipt.registryId) && originalDigest === receipt.originalInvocationDigest && resolvedDigest === receipt.resolvedInvocationDigest && sourceDigest === receipt.sourceDigest && sourceDigest === receipt.sourceSha256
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
