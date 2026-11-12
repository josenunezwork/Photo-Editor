import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageModelReceipt } from '@/lib/automation/generalImage/modelRouting';
import { decodeGeneralImageCollectionSamplePng, digestGeneralImageCollectionSampleSheet, parseGeneralImageCollectionSampleSheet, digestGeneralImageCollectionSampleDecision } from '@/lib/automation/generalImage/collection/collectionSampleSelectionProtocol';
import { selectGeneralImageCollectionSample } from './collectionSample';
import { digestGeneralImageCollectionManifest } from './collectionManifestProtocol';
import { parseGeneralImageCollectionParentRequest, parseGeneralImageCollectionReceipt, verifyGeneralImageCollectionReceipt } from './collectionReceiptProtocol';
import { collectionCount as count, collectionHash as hash, collectionId as id, collectionText as text } from './collectionGuards';
import type { GeneralImageCollectionManifest, GeneralImageCollectionMember, GeneralImageCollectionReceipt } from './collectionTypes';
import { GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA as SCHEMA, GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE as RECIPE, type GeneralImageCollectionSamplePolicy, type GeneralImageCollectionSelectionCapability, type GeneralImageCollectionSelectionRequest, type GeneralImageCollectionSelectionSettlement, type GeneralImageCollectionSelectionBlocked, type GeneralImageCollectionSelectionState, type GeneralImageCollectionSelectionModelRequest } from './collectionSelectionTypes';
const budget = { maxDepth: 14, maxNodes: 2000, maxStringCodeUnits: 20000, maxUtf8Bytes: 60000 };
export const GENERAL_IMAGE_COLLECTION_SELECTION_METADATA_BYTES = 8192;
export { digestGeneralImageCollectionSampleDecision as digestGeneralImageCollectionSelectionDecision };
export function parseGeneralImageCollectionSamplePolicy(value: unknown, members: readonly GeneralImageCollectionMember[], routing: GeneralImageCollectionManifest['routingPolicy'], budgets: GeneralImageCollectionManifest['budgets']): GeneralImageCollectionSamplePolicy | null {
  const v = readExactDataRecord(value, { required: ['kind', 'version', 'recipeVersion', 'memberIds', 'sheet', 'sheetDigest', 'routingPolicyId', 'model', 'modelCeilingMicros'] });
  const ids = v ? readDenseDataArray(v.memberIds, 12) : null;
  const sheet = v ? parseGeneralImageCollectionSampleSheet(v.sheet) : null;
  let sample: ReturnType<typeof selectGeneralImageCollectionSample>;
  try { sample = selectGeneralImageCollectionSample(members); } catch { return null; }
  if (!v || v.kind !== 'sample-trial' || v.version !== SCHEMA || v.recipeVersion !== RECIPE || !ids || ids.length < 2 || ids.some(value => !id(value)) || !sheet || sheet.cells.length !== ids.length || !sample || sample.length !== ids.length
    || sample.some((member, index) => member.memberId !== ids[index] || sheet.cells[index]?.sourcePixelDigest !== member.source.sourcePixelDigest || sheet.cells[index]?.sourceWidth !== member.source.width || sheet.cells[index]?.sourceHeight !== member.source.height)
    || !hash(v.sheetDigest) || v.routingPolicyId !== routing.policyId || v.model !== routing.routine.model || v.modelCeilingMicros !== routing.routine.maxCostMicrosPerCall || !count(v.modelCeilingMicros, 100_000_000) || v.modelCeilingMicros < 1 || v.modelCeilingMicros > budgets.modelMicros || v.modelCeilingMicros > budgets.totalMicros) return null;
  return { kind: 'sample-trial', version: SCHEMA, recipeVersion: RECIPE, memberIds: ids as string[], sheet, sheetDigest: v.sheetDigest, routingPolicyId: routing.policyId, model: routing.routine.model, modelCeilingMicros: v.modelCeilingMicros };
}
export function digestGeneralImageCollectionSelectionPolicy(policy: GeneralImageCollectionSamplePolicy): Promise<string> { return sha256Text(canonicalStableJson(policy, budget), { domain: SCHEMA }); }
export function parseGeneralImageCollectionSelectionCapability(value: unknown): GeneralImageCollectionSelectionCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready'] });
  return v?.version === SCHEMA && typeof v.ready === 'boolean' ? { version: SCHEMA, ready: v.ready } : null;
}
const parentKeys = ['version', 'collectionId', 'manifestDigest', 'ledgerId', 'admissionId', 'executionEpoch'] as const;
export function parseGeneralImageCollectionSelectionRequest(value: unknown): GeneralImageCollectionSelectionRequest | null {
  const v = readExactDataRecord(value, { required: [...parentKeys, 'selectionPolicyDigest', 'sheetDigest', 'sheetPngBase64'] });
  const parent = v ? parseGeneralImageCollectionParentRequest(Object.fromEntries(parentKeys.map(key => [key, v[key]]))) : null;
  return v && parent && hash(v.selectionPolicyDigest) && hash(v.sheetDigest) && typeof v.sheetPngBase64 === 'string' && decodeGeneralImageCollectionSamplePng(v.sheetPngBase64)
    ? { ...parent, selectionPolicyDigest: v.selectionPolicyDigest, sheetDigest: v.sheetDigest, sheetPngBase64: v.sheetPngBase64 } : null;
}
export function parseGeneralImageCollectionSelectionSettlement(value: unknown): GeneralImageCollectionSelectionSettlement | null {
  const v = readExactDataRecord(value, { required: ['schema', 'collectionId', 'manifestDigest', 'ledgerId', 'admissionId', 'executionEpoch', 'selectionId', 'selectionPolicyDigest', 'sheetDigest', 'inputDigest', 'routingPolicyId', 'model', 'reservedMicros', 'retainedMicros', 'chosenIndex', 'chosenMemberId', 'selectionKind', 'fallbackReason', 'decisionDigest', 'reason', 'modelReceipt'] });
  const receipt = v ? parseGeneralImageModelReceipt(v.modelReceipt) : null;
  if (!v || v.schema !== SCHEMA || !id(v.collectionId) || !hash(v.manifestDigest) || !id(v.ledgerId) || !id(v.admissionId) || !count(v.executionEpoch) || v.executionEpoch < 1 || !id(v.selectionId) || !hash(v.selectionPolicyDigest) || !hash(v.sheetDigest) || !hash(v.inputDigest) || !hash(v.routingPolicyId) || typeof v.model !== 'string' || !count(v.reservedMicros, 100_000_000) || v.reservedMicros < 1 || v.retainedMicros !== v.reservedMicros || !count(v.chosenIndex, 11) || !id(v.chosenMemberId) || !text(v.reason, 160) || new TextEncoder().encode(v.reason).length > 400
    || !receipt?.usage || receipt.usage.estimatedCostMicros > v.reservedMicros || receipt.taskId !== v.selectionId || receipt.intentEpoch !== 0 || receipt.route !== 'routine' || receipt.policyId !== v.routingPolicyId || receipt.model !== v.model || receipt.reservedMicros !== v.reservedMicros
    || (v.selectionKind === 'model-choice' ? v.fallbackReason !== null || !hash(v.decisionDigest) : v.selectionKind !== 'first-eligible-fallback' || v.chosenIndex !== 0 || (v.fallbackReason !== 'unsupported' && v.fallbackReason !== 'schema-invalid') || (v.fallbackReason === 'schema-invalid' ? v.decisionDigest !== null : !hash(v.decisionDigest)))) return null;
  return { ...v, modelReceipt: receipt } as unknown as GeneralImageCollectionSelectionSettlement;
}
export function parseGeneralImageCollectionSelectionBlocked(value: unknown): GeneralImageCollectionSelectionBlocked | null {
  const v = readExactDataRecord(value, { required: ['selectionId', 'selectionPolicyDigest', 'sheetDigest', 'inputDigest', 'reservedMicros', 'retainedMicros', 'dispatch', 'modelReceipt', 'decisionDigest'], optional: ['observedCostMicros'] });
  const receipt = v?.modelReceipt === null ? null : parseGeneralImageModelReceipt(v?.modelReceipt);
  if (!v || !id(v.selectionId) || !hash(v.selectionPolicyDigest) || !hash(v.sheetDigest) || !hash(v.inputDigest) || !count(v.reservedMicros, 100_000_000) || !count(v.retainedMicros) || (v.modelReceipt !== null && !receipt) || (receipt && (receipt.taskId !== v.selectionId || receipt.route !== 'routine' || receipt.intentEpoch !== 0 || receipt.reservedMicros !== v.reservedMicros || receipt.usage !== null && receipt.usage.estimatedCostMicros > v.retainedMicros)) || !(v.decisionDigest === null || hash(v.decisionDigest))
    || (v.dispatch === 'not-dispatched' ? v.retainedMicros !== 0 : (v.dispatch !== 'dispatched' && v.dispatch !== 'unknown') || v.reservedMicros < 1 || v.retainedMicros < v.reservedMicros)
    || (v.observedCostMicros !== undefined && (!count(v.observedCostMicros) || v.retainedMicros < v.observedCostMicros))) return null;
  return { ...v, modelReceipt: receipt } as unknown as GeneralImageCollectionSelectionBlocked;
}
export function parseGeneralImageCollectionSelectionState(value: unknown): GeneralImageCollectionSelectionState | null {
  try { canonicalStableJson(value, { ...budget, maxUtf8Bytes: GENERAL_IMAGE_COLLECTION_SELECTION_METADATA_BYTES }); } catch { return null; }
  const pending = readExactDataRecord(value, { required: ['state'] });
  if (pending?.state === 'pending') return { state: 'pending' };
  const selected = readExactDataRecord(value, { required: ['state', 'settlement'] });
  if (selected?.state === 'selected') { const settlement = parseGeneralImageCollectionSelectionSettlement(selected.settlement); return settlement ? { state: 'selected', settlement } : null; }
  const v = readExactDataRecord(value, { required: ['state', 'reason', 'reservation'] });
  const reservation = v ? parseGeneralImageCollectionSelectionBlocked(v.reservation) : null;
  return v?.state === 'blocked' && reservation && (v.reason !== 'decision-uncertain' || reservation.dispatch === 'dispatched' && reservation.modelReceipt?.usage !== null && reservation.modelReceipt !== null && hash(reservation.decisionDigest)) && ['decision-uncertain', 'transport-uncertain', 'accounting-uncertain', 'stopped', 'policy-changed', 'unavailable'].includes(v.reason as string)
    ? { state: 'blocked', reason: v.reason, reservation } as GeneralImageCollectionSelectionState : null;
}
export function digestGeneralImageCollectionSelectionInput(manifest: GeneralImageCollectionManifest): Promise<string> {
  const policy = manifest.canaryPolicy;
  if (policy.kind !== 'sample-trial') throw new Error('Collection sample selection is not enabled.');
  const method = manifest.method.definition;
  return sha256Text(canonicalStableJson({ sampleContext: { kind: 'collection-sample' }, sheetDigest: policy.sheetDigest, memberIds: policy.memberIds, goal: manifest.goal, visualRequirements: manifest.visualRequirements,
    method: { name: method.name, purpose: method.purpose, appliesWhen: method.appliesWhen, excludes: method.excludes, parameters: method.parameters }, routingPolicyId: policy.routingPolicyId, model: policy.model, modelCeilingMicros: policy.modelCeilingMicros }, budget), { domain: 'general-image-collection-sample-input-v1' });
}
export async function verifyGeneralImageCollectionSelectionRequest(value: GeneralImageCollectionSelectionRequest, manifest: GeneralImageCollectionManifest): Promise<boolean> {
  const request = parseGeneralImageCollectionSelectionRequest(value); const policy = manifest.canaryPolicy;
  if (!request || policy.kind !== 'sample-trial' || !parseGeneralImageCollectionSamplePolicy(policy, manifest.members, manifest.routingPolicy, manifest.budgets) || request.collectionId !== manifest.collectionId || request.manifestDigest !== await digestGeneralImageCollectionManifest(manifest) || request.sheetDigest !== policy.sheetDigest || request.selectionPolicyDigest !== await digestGeneralImageCollectionSelectionPolicy(policy)) return false;
  const png = decodeGeneralImageCollectionSamplePng(request.sheetPngBase64)!; const header = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return header.getUint32(16) === policy.sheet.width && header.getUint32(20) === policy.sheet.height && await sha256Bytes(png) === policy.sheet.pngSha256 && await digestGeneralImageCollectionSampleSheet(policy.sheet) === policy.sheetDigest;
}
/** The supplied parent is checked by its host; sample policies never infer a first-member choice. */
export function getGeneralImageCollectionCanaryMemberId(manifest: GeneralImageCollectionManifest, checkedParent?: GeneralImageCollectionReceipt): string | null {
  if (manifest.canaryPolicy.kind === 'first-eligible') return manifest.members.find(member => member.kind === 'image')?.memberId ?? null;
  const state = checkedParent?.selection;
  if (!checkedParent || checkedParent.collectionId !== manifest.collectionId || state?.state !== 'selected') return null;
  const settlement = state.settlement;
  return settlement.collectionId === checkedParent.collectionId && settlement.manifestDigest === checkedParent.manifestDigest && settlement.ledgerId === checkedParent.ledgerId && settlement.executionEpoch <= checkedParent.executionEpoch && (settlement.executionEpoch < checkedParent.executionEpoch || settlement.admissionId === checkedParent.admissionId) && checkedParent.canaryMemberId === settlement.chosenMemberId && manifest.canaryPolicy.memberIds[settlement.chosenIndex] === settlement.chosenMemberId ? settlement.chosenMemberId : null;
}
export async function verifyGeneralImageCollectionSelectionState(parent: GeneralImageCollectionReceipt, manifest: GeneralImageCollectionManifest): Promise<boolean> {
  const policy = manifest.canaryPolicy;
  if (policy.kind !== 'sample-trial') return parent.selection === undefined;
  const state = parent.selection && parseGeneralImageCollectionSelectionState(parent.selection);
  if (!state || !parseGeneralImageCollectionSamplePolicy(policy, manifest.members, manifest.routingPolicy, manifest.budgets) || await digestGeneralImageCollectionSampleSheet(policy.sheet) !== policy.sheetDigest) return false;
  if (state.state === 'pending') return parent.canaryMemberId === null && !parent.continued && parent.authorizedMemberIds.length === 0;
  const proof = state.state === 'selected' ? state.settlement : state.reservation;
  if (proof.selectionPolicyDigest !== await digestGeneralImageCollectionSelectionPolicy(policy) || proof.sheetDigest !== policy.sheetDigest || proof.inputDigest !== await digestGeneralImageCollectionSelectionInput(manifest) || (proof.reservedMicros !== policy.modelCeilingMicros && !(state.state === 'blocked' && state.reservation.dispatch === 'not-dispatched' && proof.reservedMicros === 0 && proof.retainedMicros === 0)) || parent.retained.modelMicros < proof.retainedMicros || parent.retained.totalMicros < proof.retainedMicros) return false;
  if (state.state === 'blocked') return parent.canaryMemberId === null && !parent.continued && parent.authorizedMemberIds.length === 0 && (!state.reservation.modelReceipt || state.reservation.modelReceipt.policyId === policy.routingPolicyId && state.reservation.modelReceipt.model === policy.model);
  const selected = state.settlement;
  return selected.collectionId === parent.collectionId && selected.manifestDigest === parent.manifestDigest && selected.ledgerId === parent.ledgerId && selected.executionEpoch <= parent.executionEpoch && (selected.executionEpoch < parent.executionEpoch || selected.admissionId === parent.admissionId) && selected.routingPolicyId === policy.routingPolicyId && selected.model === policy.model && getGeneralImageCollectionCanaryMemberId(manifest, parent) !== null;
}
export async function verifyGeneralImageCollectionSelectionResult(request: GeneralImageCollectionSelectionRequest, manifest: GeneralImageCollectionManifest, value: GeneralImageCollectionReceipt): Promise<boolean> {
  const parent = parseGeneralImageCollectionReceipt(value);
  if (!parent || !await verifyGeneralImageCollectionSelectionRequest(request, manifest) || !await verifyGeneralImageCollectionReceipt(parent, manifest) || parent.selection?.state === 'pending'
    || parent.collectionId !== request.collectionId || parent.manifestDigest !== request.manifestDigest || parent.ledgerId !== request.ledgerId || parent.admissionId !== request.admissionId || parent.executionEpoch !== request.executionEpoch) return false;
  return parent.selection?.state !== 'selected' || parent.selection.settlement.admissionId === request.admissionId && parent.selection.settlement.executionEpoch === request.executionEpoch;
}
export function projectGeneralImageCollectionSelectionModelRequest(manifest: GeneralImageCollectionManifest, selectionId: string, sheetPngBase64: string): GeneralImageCollectionSelectionModelRequest | null {
  const policy = manifest.canaryPolicy;
  if (policy.kind !== 'sample-trial' || !id(selectionId) || !decodeGeneralImageCollectionSamplePng(sheetPngBase64)) return null;
  const method = manifest.method.definition;
  return { sampleContext: { kind: 'collection-sample' }, selectionId, routingPolicyId: policy.routingPolicyId, model: policy.model, modelCeilingMicros: policy.modelCeilingMicros, goal: manifest.goal,
    visualRequirements: manifest.visualRequirements.map(requirement => ({ id: requirement.id, text: requirement.text })), method: { name: method.name, purpose: method.purpose, appliesWhen: method.appliesWhen, excludes: method.excludes, parameters: method.parameters.map(parameter => parameter.type === 'number' ? { name: parameter.name, type: parameter.type, min: parameter.min, max: parameter.max, default: parameter.default } : parameter.type === 'boolean' ? { name: parameter.name, type: parameter.type, default: parameter.default } : { name: parameter.name, type: parameter.type, maxLength: parameter.maxLength, default: parameter.default }) },
    sheet: { dataUrl: `data:image/png;base64,${sheetPngBase64}`, width: policy.sheet.width, height: policy.sheet.height, cells: policy.sheet.cells.map(({ index, x, y, width, height }) => ({ index, x, y, width, height })) } };
}

export { issueGeneralImageCollectionSelectionResult, isIssuedGeneralImageCollectionSelectionResult } from './collectionIssuanceProtocol';
export function parseGeneralImageCollectionSelectionResult(value: unknown): GeneralImageCollectionReceipt | null {
  const parent = parseGeneralImageCollectionReceipt(value);
  return parent?.selection && parent.selection.state !== 'pending' ? parent : null;
}
