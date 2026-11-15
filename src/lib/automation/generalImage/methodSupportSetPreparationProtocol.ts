/** V5 support-set grammar and inert proof validation preserve complete ordered census and exact origin accounting. */
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { sha256Text } from '@/lib/automation/core/digest';
import { digestGeneralImagePixels } from './pixelDigest';
import { parseGeneralImageMethodRegionPreparation, parseGeneralImageMethodRegionPreparationModel, parseGeneralImageMethodRegionPreparationRequest, verifyGeneralImageMethodRegionPreparationRequest } from './methodRegionPreparationProtocol';
import { renderGeneralImageMethodRegionQuery } from './methodProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodInvocation, GeneralImageMethodParameter } from './methodTypes';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodSupportSetSummary } from './methodRegionPreparationTypes';
import { GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA as SCHEMA, GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION as REVISION, GENERAL_IMAGE_METHOD_SUPPORT_SET_PROOF_REVISION as PROOF,
  GENERAL_IMAGE_METHOD_SUPPORT_SET_LIMITS as LIMIT, type GeneralImageMethodSupportSetPreparation, type GeneralImageMethodSupportSetCapability,
  type GeneralImageMethodSupportSetBounds, type GeneralImageMethodSupportSetGroupProof, type GeneralImageMethodSupportSetRegionLineage } from './methodSupportSetPreparationTypes';

export const GENERAL_IMAGE_METHOD_SUPPORT_SET_JSON_BUDGET = /*#__PURE__*/ Object.freeze({ maxDepth: 10, maxNodes: 700, maxStringCodeUnits: 12000, maxUtf8Bytes: 24000 });
const budget = GENERAL_IMAGE_METHOD_SUPPORT_SET_JSON_BUDGET;
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const name = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(value);
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const count = (value: unknown, maximum: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum;
const same = (a: unknown, b: unknown): boolean => canonicalStableJson(a, budget) === canonicalStableJson(b, budget);
export function parseGeneralImageMethodSupportSetPreparation(value: unknown, parameters: readonly GeneralImageMethodParameter[]): GeneralImageMethodSupportSetPreparation | null {
  const v = readExactDataRecord(value, { required: ['kind', 'model', 'groups', 'target'] });
  const model = v ? parseGeneralImageMethodRegionPreparationModel(v.model) : null;
  const groups = v ? readDenseDataArray(v.groups, LIMIT.groups) : null;
  if (!v || v.kind !== 'sam-support-set' || !model || !groups?.length || (v.target !== 'inside' && v.target !== 'outside')) return null;
  const parsed = groups.map(value => {
    const group = readExactDataRecord(value, { required: ['name', 'queryParts', 'matches'] });
    const recipe = group ? parseGeneralImageMethodRegionPreparation({ kind: 'sam-text', model, queryParts: group.queryParts, matches: group.matches, target: v.target }, parameters) : null;
    return group && name(group.name) && recipe ? Object.freeze({ name: group.name, queryParts: recipe.queryParts, matches: recipe.matches }) : null;
  });
  if (parsed.some(group => !group) || new Set(parsed.map(group => group?.name)).size !== parsed.length) return null;
  return Object.freeze({ kind: 'sam-support-set', model, groups: Object.freeze(parsed as NonNullable<typeof parsed[number]>[]), target: v.target });
}
export function parseGeneralImageMethodSupportSetCapability(value: unknown): GeneralImageMethodSupportSetCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready', 'executionRevision', 'models'] });
  const models = v ? readDenseDataArray(v.models, 4)?.map(parseGeneralImageMethodRegionPreparationModel) : null;
  if (!v || v.version !== SCHEMA || v.executionRevision !== REVISION || typeof v.ready !== 'boolean' || !models || models.some(model => !model) || v.ready && !models.length || new Set(models.map(model => model?.modelId)).size !== models.length) return null;
  return Object.freeze({ version: SCHEMA, executionRevision: REVISION, ready: v.ready, models: Object.freeze(models as NonNullable<typeof models[number]>[]) });
}
export function matchesGeneralImageMethodSupportSetCapability(method: Readonly<{ schema?: string; regionPreparation?: Readonly<{ model: unknown }> }>, value: unknown): boolean {
  const capability = parseGeneralImageMethodSupportSetCapability(value);
  return method.schema === 'general-image-method-v5' && capability?.ready === true && capability.models.some(model => same(model, method.regionPreparation?.model));
}
export function generalImageMethodSupportSetBounds(recipe: GeneralImageMethodSupportSetPreparation): GeneralImageMethodSupportSetBounds {
  if (recipe.kind !== 'sam-support-set' || !recipe.groups.length || recipe.groups.length > LIMIT.groups || (recipe.target !== 'inside' && recipe.target !== 'outside') || recipe.groups.some(group => group.matches !== 'exactly-one' && group.matches !== 'all-complete')) throw new Error('Invalid support-set bounds.');
  const groups = recipe.groups.length, unions = recipe.groups.filter(group => group.matches === 'all-complete').length;
  const final = groups > 1 ? 1 : 0, inverse = recipe.target === 'outside' ? 1 : 0, instances = Math.min(LIMIT.totalInstances, groups + 3 * unions);
  return Object.freeze({ operations: groups + unions + final + inverse, regions: instances + unions + final + inverse, instances });
}
export function renderGeneralImageMethodSupportSetGroups(definition: GeneralImageMethodDefinition, invocation: GeneralImageMethodInvocation) {
  if (definition.schema !== 'general-image-method-v5') return null;
  const rendered = definition.regionPreparation.groups.map(group => {
    const query = renderGeneralImageMethodRegionQuery({ ...definition, schema: 'general-image-method-v3', regionPreparation: { kind: 'sam-text', model: definition.regionPreparation.model, queryParts: group.queryParts, matches: group.matches, target: definition.regionPreparation.target } }, invocation);
    return query === null ? null : Object.freeze({ name: group.name, query, matches: group.matches });
  });
  return rendered.some(group => !group) ? null : Object.freeze(rendered as NonNullable<typeof rendered[number]>[]);
}
function lineage(value: unknown): GeneralImageMethodSupportSetRegionLineage | null {
  const v = readExactDataRecord(value, { required: ['id', 'version', 'maskSha256'] });
  return v && id(v.id) && count(v.version, Number.MAX_SAFE_INTEGER) && v.version > 0 && hash(v.maskSha256) ? Object.freeze({ id: v.id, version: v.version, maskSha256: v.maskSha256 }) : null;
}
const baseKeys = ['methodContentDigest', 'originalInvocationDigest', 'resolvedInvocationDigest', 'sourceDigest', 'sourceSha256', 'protectionDigest', 'effectiveMaskSha256', 'model', 'completedOperations'] as const;
export const GENERAL_IMAGE_METHOD_SUPPORT_SET_ACCOUNTING_KEYS = ['proofRevision', 'target', 'groups', 'combinedRegion', 'supportRegion', 'logicalOperations', 'logicalRegions', 'registeredRegions', 'chargedRegionOperations', 'supportOrigin', 'originPreparationId', 'supportKey'] as const;
export function parseStoredGeneralImageMethodSupportSetSummary(value: unknown): GeneralImageMethodSupportSetSummary | null {
  const v = readExactDataRecord(value, { required: [...baseKeys, ...GENERAL_IMAGE_METHOD_SUPPORT_SET_ACCOUNTING_KEYS] });
  const model = v ? parseGeneralImageMethodRegionPreparationModel(v.model) : null, groups = v ? readDenseDataArray(v.groups, LIMIT.groups) : null;
  const combinedRegion = v ? lineage(v.combinedRegion) : null, supportRegion = v ? lineage(v.supportRegion) : null;
  if (!v || v.proofRevision !== PROOF || !model || !groups?.length || !combinedRegion || !supportRegion || (v.target !== 'inside' && v.target !== 'outside')
    || !hash(v.methodContentDigest) || !hash(v.originalInvocationDigest) || !hash(v.resolvedInvocationDigest) || !hash(v.sourceDigest) || !hash(v.sourceSha256) || !hash(v.effectiveMaskSha256) || !(v.protectionDigest === null || hash(v.protectionDigest))
    || !id(v.originPreparationId) || !hash(v.supportKey)) return null;
  let instances = 0, operations = 0, regions = 0;
  const names = new Set<string>(), ids = new Set<string>(), parsed: GeneralImageMethodSupportSetGroupProof[] = [];
  for (const value of groups) {
    const g = readExactDataRecord(value, { required: ['name', 'query', 'matches', 'matchedCount', 'returnedCount', 'hasMore', 'nativeRegions', 'region', 'preAdmitInstances', 'cumulativeInstances', 'operationsBefore', 'cumulativeOperations', 'preAdmitRegions', 'cumulativeRegions'] });
    const natives = g ? readDenseDataArray(g.nativeRegions, LIMIT.instancesPerGroup)?.map(lineage) : null, region = g ? lineage(g.region) : null;
    if (!g || !name(g.name) || names.has(g.name) || typeof g.query !== 'string' || !g.query.trim() || g.query.length > LIMIT.queryCharacters || (g.matches !== 'exactly-one' && g.matches !== 'all-complete')
      || !natives?.length || natives.some(native => !native) || !region || g.hasMore !== false || g.returnedCount !== natives.length || g.matchedCount !== natives.length || g.matches === 'exactly-one' && natives.length !== 1
      || g.preAdmitInstances !== instances || g.operationsBefore !== operations || g.preAdmitRegions !== regions || instances + natives.length > LIMIT.totalInstances) return null;
    const nativeRegions = natives as NonNullable<typeof natives[number]>[];
    for (const native of nativeRegions) { if (ids.has(native.id)) return null; ids.add(native.id); }
    const union = nativeRegions.length > 1 ? 1 : 0;
    if (union ? ids.has(region.id) : !same(region, nativeRegions[0])) return null;
    if (union) ids.add(region.id);
    instances += nativeRegions.length; operations += 1 + union; regions += nativeRegions.length + union;
    if (g.cumulativeInstances !== instances || g.cumulativeOperations !== operations || g.cumulativeRegions !== regions) return null;
    names.add(g.name); parsed.push(Object.freeze({ name: g.name, query: g.query, matches: g.matches, matchedCount: nativeRegions.length, returnedCount: nativeRegions.length, hasMore: false,
      nativeRegions: Object.freeze(nativeRegions), region, preAdmitInstances: g.preAdmitInstances, cumulativeInstances: instances, operationsBefore: g.operationsBefore, cumulativeOperations: operations, preAdmitRegions: g.preAdmitRegions, cumulativeRegions: regions }));
  }
  if (parsed.length === 1 ? !same(combinedRegion, parsed[0]!.region) : ids.has(combinedRegion.id)) return null;
  if (parsed.length > 1) { operations++; regions++; ids.add(combinedRegion.id); }
  if (v.target === 'inside' ? !same(supportRegion, combinedRegion) : ids.has(supportRegion.id)) return null;
  if (v.target === 'outside') { operations++; regions++; }
  if (v.logicalOperations !== operations || v.logicalRegions !== regions || operations > LIMIT.operations || regions > LIMIT.regions
    || (v.supportOrigin === 'computed' ? v.completedOperations !== operations || v.chargedRegionOperations !== operations || v.registeredRegions !== regions
      : v.supportOrigin !== 'same-task-reuse' || v.completedOperations !== 0 || v.chargedRegionOperations !== 0 || v.registeredRegions !== 0)) return null;
  return Object.freeze({ methodContentDigest: v.methodContentDigest, originalInvocationDigest: v.originalInvocationDigest, resolvedInvocationDigest: v.resolvedInvocationDigest,
    sourceDigest: v.sourceDigest, sourceSha256: v.sourceSha256, protectionDigest: v.protectionDigest, effectiveMaskSha256: v.effectiveMaskSha256, model,
    completedOperations: v.supportOrigin === 'computed' ? operations : 0, proofRevision: PROOF, target: v.target, groups: Object.freeze(parsed), combinedRegion, supportRegion, logicalOperations: operations, logicalRegions: regions,
    registeredRegions: v.supportOrigin === 'computed' ? regions : 0, chargedRegionOperations: v.supportOrigin === 'computed' ? operations : 0, supportOrigin: v.supportOrigin === 'computed' ? 'computed' : 'same-task-reuse', originPreparationId: v.originPreparationId, supportKey: v.supportKey });
}
export function matchesGeneralImageMethodSupportSetSummary(definition: GeneralImageMethodDefinition, value: unknown, invocation?: GeneralImageMethodInvocation): boolean {
  const summary = parseStoredGeneralImageMethodSupportSetSummary(value);
  if (definition.schema !== 'general-image-method-v5' || !summary || !same(summary.model, definition.regionPreparation.model) || summary.target !== definition.regionPreparation.target || summary.groups.length !== definition.regionPreparation.groups.length) return false;
  const rendered = invocation ? renderGeneralImageMethodSupportSetGroups(definition, invocation) : null;
  return definition.regionPreparation.groups.every((group, index) => {
    const proof = summary.groups[index]!;
    const literal = group.queryParts.every(part => part.kind === 'literal') ? group.queryParts.map(part => part.kind === 'literal' ? part.text : '').join('') : null;
    return proof.name === group.name && proof.matches === group.matches && (invocation ? rendered?.[index]?.query === proof.query : literal === null || literal === proof.query);
  });
}
export async function digestGeneralImageMethodSupportSetKey(request: GeneralImageMethodRegionPreparationRequest, registryId: string, capability: unknown): Promise<string> {
  const parsed = parseGeneralImageMethodRegionPreparationRequest(request, undefined, capability), cap = parseGeneralImageMethodSupportSetCapability(capability);
  if (!parsed || !cap?.ready || !id(registryId) || parsed.method.definition.schema !== 'general-image-method-v5' || !await verifyGeneralImageMethodRegionPreparationRequest(parsed, undefined, cap)) throw new Error('Invalid support-set identity.');
  const groups = renderGeneralImageMethodSupportSetGroups(parsed.method.definition, parsed.invocation);
  if (!groups) throw new Error('Invalid support-set queries.');
  return sha256Text(canonicalStableJson({ registryId, taskId: parsed.taskId, intentEpoch: parsed.intentEpoch, methodContentDigest: parsed.method.contentDigest,
    source: { assetId: parsed.source.id, width: parsed.source.width, height: parsed.source.height, sourceSha256: await digestGeneralImagePixels(parsed.source) }, protectionDigest: parsed.protectionMask ? await digestGeneralImagePixels(parsed.protectionMask) : null,
    model: parsed.method.definition.regionPreparation.model, groups, target: parsed.method.definition.regionPreparation.target, capability: { version: cap.version, executionRevision: cap.executionRevision } }, budget), { domain: 'general-image-method-support-set-key-v1' });
}
