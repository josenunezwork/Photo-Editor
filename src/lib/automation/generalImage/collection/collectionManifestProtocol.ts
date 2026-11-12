import { parseGeneralImageCollectionReferencePolicy, matchesGeneralImageCollectionReferenceInvocation } from './collectionReferenceProtocol';
import type { GeneralImageCollectionReferencePolicy } from './collectionReferenceTypes';
import { parseGeneralImageCollectionSamplePolicy } from './collectionSelectionProtocol';
import { digestGeneralImageCollectionSampleSheet } from '@/lib/automation/generalImage/collection/collectionSampleSelectionProtocol';
import { supportsGeneralImageCollectionModelHolds } from './collectionRepairBudget';
import { parseGeneralImageCollectionRepairPolicy } from './collectionRepairProtocol';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation, parseGeneralImageMethodInvocation, parseStoredGeneralImageMethodVersion, validateGeneralImageMethodInvocation, validateGeneralImageMethodPreparationInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { parseGeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/modelRouting';
import { parseGeneralImageImageServiceDescriptor } from '@/lib/automation/generalImage/protocol';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { GENERAL_IMAGE_COLLECTION_LIMITS as LIMIT, GENERAL_IMAGE_COLLECTION_SCHEMA as SCHEMA, type GeneralImageCollectionAdmission, type GeneralImageCollectionManifest, type GeneralImageCollectionMember } from './collectionTypes';
import { COLLECTION_JSON_BUDGET as BUDGET, collectionCount as count, collectionHash as hash, collectionId as id, collectionText as text, parseGeneralImageCollectionBudgets } from './collectionGuards';

export { parseGeneralImageCollectionSourceIdentity } from './collectionIdentityProtocol';
import { parseGeneralImageCollectionSourceIdentity } from './collectionIdentityProtocol';
export function parseGeneralImageCollectionMember(value: unknown, referencePolicy?: GeneralImageCollectionReferencePolicy): GeneralImageCollectionMember | null {
  const v = readExactDataRecord(value, { required: ['memberId', 'index', 'kind'], optional: ['source', 'invocation', 'invocationDigest', 'duplicateOfMemberId', 'originalSha256', 'encodedBytes', 'reason'] });
  if (!v || !id(v.memberId) || !count(v.index, LIMIT.members - 1)) return null;
  if (v.kind === 'image') {
    const x = readExactDataRecord(value, { required: ['memberId', 'index', 'kind', 'source', 'invocation', 'invocationDigest'], optional: ['duplicateOfMemberId'] });
    const source = x ? parseGeneralImageCollectionSourceIdentity(x.source) : null;
    const invocation = x ? parseGeneralImageMethodInvocation(x.invocation) : null;
    return x && source && invocation && (referencePolicy ? canonicalStableJson(invocation.referenceBindings, BUDGET) === canonicalStableJson(referencePolicy.bindings, BUDGET) : invocation.referenceBindings.length === 0) && invocation.targetRegionId === undefined && hash(x.invocationDigest) && (x.duplicateOfMemberId === undefined || id(x.duplicateOfMemberId))
      ? { memberId: v.memberId, index: v.index, kind: 'image', source, invocation, invocationDigest: x.invocationDigest, ...(typeof x.duplicateOfMemberId === 'string' ? { duplicateOfMemberId: x.duplicateOfMemberId } : {}) } : null;
  }
  const x = readExactDataRecord(value, { required: ['memberId', 'index', 'kind', 'originalSha256', 'encodedBytes', 'reason'] });
  if (!x || x.kind !== 'unsupported' || !(x.originalSha256 === null || hash(x.originalSha256)) || !count(x.encodedBytes) || !['unsupported-format', 'file-too-large', 'pixel-limit', 'decode-failed', 'read-failed'].includes(x.reason as string)
    || (x.originalSha256 === null && x.reason !== 'read-failed' && x.reason !== 'file-too-large') || (x.reason === 'file-too-large' && x.encodedBytes <= LIMIT.encodedBytesPerMember)) return null;
  return { memberId: v.memberId, index: v.index, kind: 'unsupported', originalSha256: x.originalSha256, encodedBytes: x.encodedBytes, reason: x.reason } as GeneralImageCollectionMember;
}
export function parseGeneralImageCollectionManifest(value: unknown): GeneralImageCollectionManifest | null {
  try { canonicalStableJson(value, BUDGET); } catch { return null; }
  const v = readExactDataRecord(value, { required: ['schema', 'collectionId', 'members', 'method', 'goal', 'visualRequirements', 'sharePreviews', 'shareImageService', 'imageService', 'serviceContextDigest', 'routingPolicy', 'budgets', 'canaryPolicy'], optional: ['numericRepair', 'sharedReference'] });
  const sharedReference = v?.sharedReference === undefined ? null : parseGeneralImageCollectionReferencePolicy(v.sharedReference);
  if (v?.sharedReference !== undefined && !sharedReference) return null;
  const members = v ? readDenseDataArray(v.members, LIMIT.members)?.map(member => parseGeneralImageCollectionMember(member, sharedReference ?? undefined)) : null;
  const method = v ? parseStoredGeneralImageMethodVersion(v.method) : null;
  const routingPolicy = v ? parseGeneralImageModelRoutingPolicy(v.routingPolicy) : null;
  const budgets = v ? parseGeneralImageCollectionBudgets(v.budgets) : null;
  const imageService = v?.imageService === null ? null : parseGeneralImageImageServiceDescriptor(v?.imageService);
  const requirements = v ? readDenseDataArray(v.visualRequirements, 6) : null;
  const canary = v ? readExactDataRecord(v.canaryPolicy, { required: ['kind'] }) : null;
  if (!v || v.schema !== SCHEMA || !id(v.collectionId) || !members?.length || members.some(member => !member) || !method || (sharedReference ? !matchesGeneralImageCollectionSharedReferenceMethod(sharedReference, method.definition) : method.definition.referenceSlots.length !== 0) || method.definition.artifact.kind === 'composition' || !routingPolicy || !budgets || budgets.modelMicros < 1 || budgets.totalMicros < 1 || budgets.modelMicros > 1_000_000_000 || budgets.imageMicros > 1_000_000_000 || budgets.totalMicros > 1_000_000_000
    || !text(v.goal, 4000) || v.sharePreviews !== true || typeof v.shareImageService !== 'boolean' || !requirements?.length) return null;
  const artifact = method.definition.artifact;
  if (artifact.kind === 'image-service' ? !v.shareImageService || !imageService || !hash(v.serviceContextDigest) || (artifact.target !== 'task-allowed-area' && method.definition.schema !== 'general-image-method-v3') : v.shareImageService || v.imageService !== null || v.serviceContextDigest !== null) return null;
  const numericRepair = v.numericRepair === undefined ? null : parseGeneralImageCollectionRepairPolicy(v.numericRepair, method.definition);
  if (sharedReference && v.numericRepair !== undefined) return null;
  if (v.numericRepair !== undefined && !numericRepair) return null;
  const valid = members as GeneralImageCollectionMember[];
  if (new Set(valid.map(member => member.memberId)).size !== valid.length) return null;
  for (let index = 0; index < valid.length; index++) {
    const member = valid[index]!;
    if (member.index !== index) return null;
    if (member.kind !== 'image') continue;
    if (sharedReference && !supportsGeneralImageCollectionReferenceAssetBounds(member.source, sharedReference.source)) return null;
    if (!(sharedReference ? matchesGeneralImageCollectionReferenceInvocation(sharedReference, method.definition, member.invocation) : method.definition.schema === 'general-image-method-v3' ? validateGeneralImageMethodPreparationInvocation(method.definition, member.invocation) : validateGeneralImageMethodInvocation(method.definition, member.invocation, []))) return null;
    if (member.duplicateOfMemberId) {
      const original = valid.slice(0, index).find(other => other.memberId === member.duplicateOfMemberId);
      if (original?.kind !== 'image' || original.source.sourcePixelDigest !== member.source.sourcePixelDigest || original.source.width !== member.source.width || original.source.height !== member.source.height || original.source.decodeRevision !== member.source.decodeRevision) return null;
    }
  }
  const canaryPolicy = canary?.kind === 'first-eligible' ? { kind: 'first-eligible' as const } : parseGeneralImageCollectionSamplePolicy(v.canaryPolicy, valid, routingPolicy, budgets);
  if (!canaryPolicy) return null;
  const visualRequirements = requirements.map(value => { const x = readExactDataRecord(value, { required: ['id', 'text'] }); return x && id(x.id) && !x.id.startsWith('method-req-') && text(x.text, 300) ? { id: x.id, text: x.text } : null; });
  if (visualRequirements.some(requirement => !requirement) || new Set(visualRequirements.map(requirement => requirement?.id)).size !== visualRequirements.length) return null;
  return { schema: SCHEMA, collectionId: v.collectionId, members: valid, method, goal: v.goal, visualRequirements: visualRequirements as NonNullable<typeof visualRequirements[number]>[], sharePreviews: true, shareImageService: v.shareImageService, imageService, serviceContextDigest: v.serviceContextDigest as string | null, routingPolicy, budgets, ...(numericRepair ? { numericRepair } : {}), ...(sharedReference ? { sharedReference } : {}), canaryPolicy };
}
export function digestGeneralImageCollectionManifest(value: GeneralImageCollectionManifest): Promise<string> { return sha256Text(canonicalStableJson(value, BUDGET), { domain: SCHEMA }); }
export function digestGeneralImageCollectionVisualRequirements(value: GeneralImageCollectionManifest['visualRequirements']): Promise<string> { return sha256Text(canonicalStableJson(value, BUDGET), { domain: 'general-image-collection-visual-requirements-v1' }); }
export function parseGeneralImageCollectionAdmission(value: unknown): GeneralImageCollectionAdmission | null {
  const v = readExactDataRecord(value, { required: ['version', 'manifest', 'manifestDigest'] });
  const manifest = v ? parseGeneralImageCollectionManifest(v.manifest) : null;
  return v?.version === 'general-image-v13' && manifest && hash(v.manifestDigest) && manifest.members.some(member => member.kind === 'image') && supportsGeneralImageCollectionModelHolds(manifest) ? { version: 'general-image-v13', manifest, manifestDigest: v.manifestDigest } : null;
}
export async function verifyGeneralImageCollectionAdmission(value: GeneralImageCollectionAdmission): Promise<boolean> {
  const parsed = parseGeneralImageCollectionAdmission(value);
  return !!parsed && await digestGeneralImageCollectionManifest(parsed.manifest) === parsed.manifestDigest && await verifyGeneralImageCollectionManifest(parsed.manifest);
}

/** Census history remains valid without an executable member; live admission checks eligibility separately. */
export async function verifyGeneralImageCollectionManifest(value: GeneralImageCollectionManifest): Promise<boolean> {
  const manifest = parseGeneralImageCollectionManifest(value);
  if (manifest?.canaryPolicy.kind === 'sample-trial' && await digestGeneralImageCollectionSampleSheet(manifest.canaryPolicy.sheet) !== manifest.canaryPolicy.sheetDigest) return false;
  if (!manifest || await digestGeneralImageMethodDefinition(manifest.method.definition) !== manifest.method.contentDigest) return false;
  if (manifest.imageService && await digestGeneralImageImageServiceContext(manifest.imageService) !== manifest.serviceContextDigest) return false;
  for (const member of manifest.members) if (member.kind === 'image' && await digestGeneralImageMethodInvocation(member.invocation) !== member.invocationDigest) return false;
  return true;
}

export function matchesGeneralImageCollectionSharedReferenceMethod(policy: GeneralImageCollectionReferencePolicy, definition: GeneralImageCollectionManifest['method']['definition']): boolean {
  return (definition.schema === 'general-image-method-v1' || definition.schema === 'general-image-method-v4' && definition.referenceSlots.length === 1 && definition.referenceSlots[0]?.required === true) && definition.artifact.kind === 'python' && definition.referenceSlots.length >= 1 && definition.referenceSlots.length <= 4 && policy.bindings.length === definition.referenceSlots.length && definition.referenceSlots.every((slot, index) => policy.bindings[index]?.name === slot.name && policy.bindings[index]?.assetId === 'collection-reference');
}
export function createGeneralImageCollectionReferenceBindings(definition: GeneralImageCollectionManifest['method']['definition']) {
  return (definition.schema === 'general-image-method-v1' || definition.schema === 'general-image-method-v4' && definition.referenceSlots.length === 1 && definition.referenceSlots[0]?.required === true) && definition.artifact.kind === 'python' && definition.referenceSlots.length >= 1 && definition.referenceSlots.length <= 4 ? definition.referenceSlots.map(slot => ({ name: slot.name, assetId: 'collection-reference' as const })) : null;
}

export function supportsGeneralImageCollectionReferenceAssetBounds(source: Readonly<{ width: number; height: number }>, reference: Readonly<{ width: number; height: number }>): boolean {
  return [source, reference].every(asset => Number.isSafeInteger(asset.width) && Number.isSafeInteger(asset.height) && asset.width > 0 && asset.height > 0 && asset.width * asset.height <= LIMIT.pixelsPerMember);
}
