import { digestGeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitness';
import { GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { digestGeneralImageCollectionReferenceSet, projectGeneralImageCollectionReferenceWitness } from './collectionReferenceProtocol';
import { getGeneralImageCollectionCanaryMemberId, parseGeneralImageCollectionSelectionState, verifyGeneralImageCollectionSelectionState } from './collectionSelectionProtocol';
import { supportsGeneralImageCollectionModelHolds } from './collectionRepairBudget';
import { parseGeneralImageCollectionRepairProof, parseGeneralImageCollectionRepairTrace, verifyGeneralImageCollectionRepairProof } from './collectionRepairProtocol';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord, type ExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageAsset, parseGeneralImageModelTurnResult } from '@/lib/automation/generalImage/protocol';
import { parseStoredGeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import type { GeneralImageModelTurnResult } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { GENERAL_IMAGE_COLLECTION_LIMITS as LIMIT, GENERAL_IMAGE_COLLECTION_SCHEMA as SCHEMA, type GeneralImageCollectionCapability, type GeneralImageCollectionContinue, type GeneralImageCollectionExecutionBinding, type GeneralImageCollectionComputeSourceBinding, type GeneralImageCollectionItemAdmission, type GeneralImageCollectionItemReceipt, type GeneralImageCollectionItemResultReceipt, type GeneralImageCollectionItemResultRequest, type GeneralImageCollectionManifest, type GeneralImageCollectionParentRequest, type GeneralImageCollectionReceipt, type GeneralImageCollectionResultIdentity, type GeneralImageCollectionResume, type GeneralImageCollectionRetireReceipt, type GeneralImageCollectionRetireRequest, type GeneralImageCollectionDeliveryIntent, type GeneralImageCollectionDeliveryObservation } from './collectionTypes';
import { COLLECTION_JSON_BUDGET as BUDGET, collectionCount as count, collectionHash as hash, collectionId as id, collectionText as text, parseGeneralImageCollectionBudgets } from './collectionGuards';
import { digestGeneralImageCollectionManifest, parseGeneralImageCollectionManifest, parseGeneralImageCollectionSourceIdentity } from './collectionManifestProtocol';
const bindingKeys = ['collectionId', 'manifestDigest', 'admissionId', 'executionEpoch', 'memberId', 'attemptId'] as const;
const parentKeys = ['version', 'collectionId', 'manifestDigest', 'ledgerId', 'admissionId', 'executionEpoch'] as const;
const pick = (value: ExactDataRecord, keys: readonly string[]): Record<string, unknown> => Object.fromEntries(keys.map(key => [key, value[key]]));
const ids = (value: unknown): readonly string[] | null => {
  const list = readDenseDataArray(value, LIMIT.members);
  return list && list.every(id) && new Set(list).size === list.length ? list as string[] : null;
};
export function parseGeneralImageCollectionCapability(value: unknown): GeneralImageCollectionCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready'] });
  return v?.version === SCHEMA && typeof v.ready === 'boolean' ? { version: SCHEMA, ready: v.ready } : null;
}
export function parseGeneralImageCollectionExecutionBinding(value: unknown): GeneralImageCollectionExecutionBinding | null {
  const v = readExactDataRecord(value, { required: bindingKeys, optional: ['referenceSetDigest'] });
  return v && (v.referenceSetDigest === undefined || hash(v.referenceSetDigest)) && id(v.collectionId) && hash(v.manifestDigest) && id(v.admissionId) && count(v.executionEpoch) && v.executionEpoch > 0 && id(v.memberId) && id(v.attemptId)
    ? { collectionId: v.collectionId, manifestDigest: v.manifestDigest, admissionId: v.admissionId, executionEpoch: v.executionEpoch, memberId: v.memberId, attemptId: v.attemptId, ...(v.referenceSetDigest === undefined ? {} : { referenceSetDigest: v.referenceSetDigest as string }) } : null;
}
export function parseGeneralImageCollectionComputeSourceBinding(value: unknown): GeneralImageCollectionComputeSourceBinding | null {
  const v = readExactDataRecord(value, { required: [...bindingKeys, 'kind', 'source'], optional: ['referenceSetDigest'] });
  const binding = v ? parseGeneralImageCollectionExecutionBinding({ ...pick(v, bindingKeys), ...(v.referenceSetDigest === undefined ? {} : { referenceSetDigest: v.referenceSetDigest }) }) : null;
  const source = v ? parseGeneralImageCollectionSourceIdentity(v.source) : null;
  return v?.kind === 'collection-asset' && binding && source ? { ...binding, kind: 'collection-asset', source } : null;
}
export { parseGeneralImageCollectionParentRequest } from './collectionIdentityProtocol';
import { parseGeneralImageCollectionParentRequest } from './collectionIdentityProtocol';
export function parseGeneralImageCollectionReceipt(value: unknown): GeneralImageCollectionReceipt | null {
  const v = readExactDataRecord(value, { required: ['collectionId', 'manifestDigest', 'ledgerId', 'admissionId', 'executionEpoch', 'ledgerRevision', 'retained', 'authorizedMemberIds', 'canaryMemberId', 'continued', 'stopped'], optional: ['selection'] });
  const selection = v?.selection === undefined ? null : parseGeneralImageCollectionSelectionState(v.selection);
  if (v?.selection !== undefined && !selection) return null;
  const executable = selection === null || selection.state === 'selected';
  const retained = v ? parseGeneralImageCollectionBudgets(v.retained) : null;
  const authorizedMemberIds = v ? ids(v.authorizedMemberIds) : null;
  return v && id(v.collectionId) && hash(v.manifestDigest) && id(v.ledgerId) && id(v.admissionId) && count(v.executionEpoch) && v.executionEpoch > 0 && count(v.ledgerRevision) && v.ledgerRevision > 0 && retained && authorizedMemberIds && (executable ? id(v.canaryMemberId) : v.canaryMemberId === null && authorizedMemberIds.length === 0 && v.continued === false) && typeof v.continued === 'boolean' && typeof v.stopped === 'boolean'
    ? { collectionId: v.collectionId, manifestDigest: v.manifestDigest, ledgerId: v.ledgerId, admissionId: v.admissionId, executionEpoch: v.executionEpoch, ledgerRevision: v.ledgerRevision, retained, authorizedMemberIds, canaryMemberId: v.canaryMemberId as string | null, ...(selection ? { selection } : {}), continued: v.continued, stopped: v.stopped } : null;
}
export async function verifyGeneralImageCollectionReceipt(receipt: GeneralImageCollectionReceipt, manifest: GeneralImageCollectionManifest): Promise<boolean> {
  const parsed = parseGeneralImageCollectionReceipt(receipt);
  const members = manifest.members.filter(member => member.kind === 'image');
  return !!parsed && parsed.collectionId === manifest.collectionId && parsed.manifestDigest === await digestGeneralImageCollectionManifest(manifest) && (manifest.canaryPolicy.kind === 'first-eligible' ? parsed.selection === undefined && parsed.canaryMemberId === members[0]?.memberId : await verifyGeneralImageCollectionSelectionState(parsed, manifest)) && parsed.authorizedMemberIds.every(memberId => members.some(member => member.memberId === memberId));
}
export function parseGeneralImageCollectionResume(value: unknown): GeneralImageCollectionResume | null {
  const v = readExactDataRecord(value, { required: ['version', 'manifest', 'manifestDigest', 'ledgerId', 'expectedExecutionEpoch', 'expectedLedgerRevision', 'memberIds'] });
  const manifest = v ? parseGeneralImageCollectionManifest(v.manifest) : null;
  const memberIds = v ? ids(v.memberIds) : null;
  return v?.version === 'general-image-v13' && manifest && supportsGeneralImageCollectionModelHolds(manifest) && hash(v.manifestDigest) && id(v.ledgerId) && count(v.expectedExecutionEpoch) && v.expectedExecutionEpoch > 0 && count(v.expectedLedgerRevision) && v.expectedLedgerRevision > 0 && memberIds && memberIds.every(memberId => manifest.members.some(member => member.kind === 'image' && member.memberId === memberId))
    ? { version: 'general-image-v13', manifest, manifestDigest: v.manifestDigest, ledgerId: v.ledgerId, expectedExecutionEpoch: v.expectedExecutionEpoch, expectedLedgerRevision: v.expectedLedgerRevision, memberIds } : null;
}
export function parseGeneralImageCollectionItemAdmission(value: unknown): GeneralImageCollectionItemAdmission | null {
  const v = readExactDataRecord(value, { required: [...parentKeys, 'memberId', 'attemptId', 'taskId', 'source', 'sourceIdentity', 'deadlineAt'] });
  const parent = v ? parseGeneralImageCollectionParentRequest(pick(v, parentKeys)) : null;
  const source = v ? parseGeneralImageAsset(v.source) : null;
  const sourceIdentity = v ? parseGeneralImageCollectionSourceIdentity(v.sourceIdentity) : null;
  return v && parent && id(v.memberId) && id(v.attemptId) && id(v.taskId) && source?.id === 'source' && source.role === 'source' && source.name === 'Source' && sourceIdentity && source.width === sourceIdentity.width && source.height === sourceIdentity.height && count(v.deadlineAt) && v.deadlineAt > 0
    ? { ...parent, memberId: v.memberId, attemptId: v.attemptId, taskId: v.taskId, source, sourceIdentity, deadlineAt: v.deadlineAt } : null;
}
export function parseGeneralImageCollectionItemReceipt(value: unknown): GeneralImageCollectionItemReceipt | null {
  const v = readExactDataRecord(value, { required: [...bindingKeys, 'ledgerId', 'ledgerRevision', 'taskId', 'sourceIdentity', 'methodContentDigest', 'invocationDigest', 'visualRequirementsDigest', 'budgets', 'deadlineAt', 'isCanary'], optional: ['referenceSetDigest'] });
  const binding = v ? parseGeneralImageCollectionExecutionBinding({ ...pick(v, bindingKeys), ...(v.referenceSetDigest === undefined ? {} : { referenceSetDigest: v.referenceSetDigest }) }) : null;
  const sourceIdentity = v ? parseGeneralImageCollectionSourceIdentity(v.sourceIdentity) : null;
  const budgets = v ? parseGeneralImageCollectionBudgets(v.budgets) : null;
  return v && binding && sourceIdentity && budgets && id(v.ledgerId) && count(v.ledgerRevision) && v.ledgerRevision > 0 && id(v.taskId) && hash(v.methodContentDigest) && hash(v.invocationDigest) && hash(v.visualRequirementsDigest) && count(v.deadlineAt) && v.deadlineAt > 0 && typeof v.isCanary === 'boolean'
    ? { ...binding, ledgerId: v.ledgerId, ledgerRevision: v.ledgerRevision, taskId: v.taskId, sourceIdentity, methodContentDigest: v.methodContentDigest, invocationDigest: v.invocationDigest, visualRequirementsDigest: v.visualRequirementsDigest, budgets, deadlineAt: v.deadlineAt, isCanary: v.isCanary } : null;
}
export function parseGeneralImageCollectionContinue(value: unknown): GeneralImageCollectionContinue | null {
  const v = readExactDataRecord(value, { required: [...parentKeys, 'canaryMemberId', 'canaryAttemptId', 'candidatePixelDigest', 'reviewReceiptId'] });
  const parent = v ? parseGeneralImageCollectionParentRequest(pick(v, parentKeys)) : null;
  return v && parent && id(v.canaryMemberId) && id(v.canaryAttemptId) && hash(v.candidatePixelDigest) && hash(v.reviewReceiptId) ? { ...parent, canaryMemberId: v.canaryMemberId, canaryAttemptId: v.canaryAttemptId, candidatePixelDigest: v.candidatePixelDigest, reviewReceiptId: v.reviewReceiptId } : null;
}
export function parseGeneralImageCollectionResultIdentity(value: unknown): GeneralImageCollectionResultIdentity | null {
  const v = readExactDataRecord(value, { required: ['collectionId', 'memberId', 'attemptId', 'executionEpoch', 'manifestDigest', 'sourceOriginalSha256', 'sourcePixelDigest', 'methodContentDigest', 'invocationDigest', 'candidatePixelDigest', 'candidatePngDigest', 'visualRequirementsDigest', 'reviewReceiptId'], optional: ['resolvedInvocationDigest', 'serviceContextDigest', 'preparation', 'repair', 'referenceSetDigest'] });
  if (v?.referenceSetDigest !== undefined && (!hash(v.referenceSetDigest) || v.repair !== undefined || v.serviceContextDigest !== undefined)) return null;
  const repair = v?.repair === undefined ? null : parseGeneralImageCollectionRepairProof(v.repair);
  if (v?.repair !== undefined && (!repair || v.preparation !== undefined || v.resolvedInvocationDigest !== undefined || v.serviceContextDigest !== undefined || repair.sourcePixelDigest !== v.sourcePixelDigest || repair.methodContentDigest !== v.methodContentDigest || repair.originalInvocationDigest !== v.invocationDigest || repair.negative.candidatePixelDigest === v.candidatePixelDigest || repair.negative.reviewReceiptId === v.reviewReceiptId)) return null;
  const preparation = v?.preparation === undefined ? null : parseStoredGeneralImageMethodRegionPreparationSummary(v.preparation);
  const preparedReference=preparation?.proofRevision===GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION;
  if(v&&((v.referenceSetDigest!==undefined&&v.preparation!==undefined&&!preparedReference)||(preparedReference&&v.referenceSetDigest===undefined)||(v.referenceSetDigest!==undefined&&v.preparation===undefined&&v.resolvedInvocationDigest!==undefined)))return null;
  if (!v || !id(v.collectionId) || !id(v.memberId) || !id(v.attemptId) || !count(v.executionEpoch) || v.executionEpoch < 1 || !['manifestDigest', 'sourceOriginalSha256', 'sourcePixelDigest', 'methodContentDigest', 'invocationDigest', 'candidatePixelDigest', 'candidatePngDigest', 'visualRequirementsDigest', 'reviewReceiptId'].every(key => hash(v[key]))
    || (v.serviceContextDigest !== undefined && !hash(v.serviceContextDigest)) || (v.resolvedInvocationDigest !== undefined && !hash(v.resolvedInvocationDigest))
    || (v.preparation === undefined ? v.resolvedInvocationDigest !== undefined : !preparation || preparation.methodContentDigest !== v.methodContentDigest || preparation.originalInvocationDigest !== v.invocationDigest || preparation.resolvedInvocationDigest !== v.resolvedInvocationDigest || preparation.sourceDigest !== v.sourcePixelDigest)) return null;
  return { collectionId: v.collectionId, memberId: v.memberId, attemptId: v.attemptId, executionEpoch: v.executionEpoch, manifestDigest: v.manifestDigest, sourceOriginalSha256: v.sourceOriginalSha256, sourcePixelDigest: v.sourcePixelDigest, methodContentDigest: v.methodContentDigest, invocationDigest: v.invocationDigest,
    candidatePixelDigest: v.candidatePixelDigest, candidatePngDigest: v.candidatePngDigest, visualRequirementsDigest: v.visualRequirementsDigest, reviewReceiptId: v.reviewReceiptId,
    ...(v.referenceSetDigest === undefined ? {} : { referenceSetDigest: v.referenceSetDigest as string }), ...(repair ? { repair } : {}), ...(typeof v.resolvedInvocationDigest === 'string' ? { resolvedInvocationDigest: v.resolvedInvocationDigest } : {}), ...(typeof v.serviceContextDigest === 'string' ? { serviceContextDigest: v.serviceContextDigest } : {}), ...(preparation ? { preparation } : {}) } as GeneralImageCollectionResultIdentity;
}
export function digestGeneralImageCollectionResultIdentity(value: GeneralImageCollectionResultIdentity): Promise<string> { return sha256Text(canonicalStableJson(value, BUDGET), { domain: 'general-image-collection-result-v1' }); }
export function parseGeneralImageCollectionItemResultRequest(value: unknown): GeneralImageCollectionItemResultRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'collectionBinding', 'taskId', 'outcome', 'result', 'reason'], optional: ['repair'] });
  const repair = v?.repair === undefined ? null : parseGeneralImageCollectionRepairTrace(v.repair);
  if (v?.repair !== undefined && !repair) return null;
  const binding = v ? parseGeneralImageCollectionExecutionBinding(v.collectionBinding) : null;
  const result = v?.result === null ? null : parseGeneralImageCollectionResultIdentity(v?.result);
  if (!v || v.version !== 'general-image-v13' || !binding || !id(v.taskId) || !['ready', 'needs-repair', 'unresolved'].includes(v.outcome as string) || !(v.reason === null || text(v.reason, 240)) || (v.outcome === 'ready' ? !result : v.result !== null) || (result && (result.collectionId !== binding.collectionId || result.memberId !== binding.memberId || result.attemptId !== binding.attemptId || result.executionEpoch !== binding.executionEpoch || result.manifestDigest !== binding.manifestDigest || result.referenceSetDigest !== binding.referenceSetDigest))) return null;
  if (result !== null && repair !== null || result?.repair && result.repair.proposalReceipt.taskId !== v.taskId) return null;
  return { version: 'general-image-v13', collectionBinding: binding, taskId: v.taskId, outcome: v.outcome, result, reason: v.reason, ...(repair ? { repair } : {}) } as GeneralImageCollectionItemResultRequest;
}
export function parseGeneralImageCollectionItemResultReceipt(value: unknown): GeneralImageCollectionItemResultReceipt | null {
  const v = readExactDataRecord(value, { required: ['collectionBinding', 'ledgerId', 'ledgerRevision', 'taskId', 'outcome', 'dispatch', 'retained', 'conclusive', 'result'], optional: ['repair'] });
  const request = v ? parseGeneralImageCollectionItemResultRequest({ version: 'general-image-v13', collectionBinding: v.collectionBinding, taskId: v.taskId, outcome: v.outcome, result: v.result, reason: null, ...(v.repair === undefined ? {} : { repair: v.repair }) }) : null;
  const retained = v ? parseGeneralImageCollectionBudgets(v.retained) : null;
  if (!v || !request || !retained || !id(v.ledgerId) || !count(v.ledgerRevision) || v.ledgerRevision < 1 || !['never-dispatched', 'dispatched', 'unknown'].includes(v.dispatch as string) || typeof v.conclusive !== 'boolean' || (v.outcome === 'ready' && (!v.conclusive || v.dispatch !== 'dispatched')) || (v.dispatch === 'unknown' && v.conclusive)) return null;
  return { collectionBinding: request.collectionBinding, ledgerId: v.ledgerId, ledgerRevision: v.ledgerRevision, taskId: request.taskId, outcome: request.outcome, dispatch: v.dispatch, retained, conclusive: v.conclusive, result: request.result, ...(request.repair ? { repair: request.repair } : {}) } as GeneralImageCollectionItemResultReceipt;
}
export function parseGeneralImageCollectionRetireRequest(value: unknown): GeneralImageCollectionRetireRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'collectionBinding', 'taskId'] });
  const binding = v ? parseGeneralImageCollectionExecutionBinding(v.collectionBinding) : null;
  return v?.version === 'general-image-v13' && binding && id(v.taskId) ? { version: 'general-image-v13', collectionBinding: binding, taskId: v.taskId } : null;
}
export function parseGeneralImageCollectionRetireReceipt(value: unknown): GeneralImageCollectionRetireReceipt | null {
  const v = readExactDataRecord(value, { required: ['collectionBinding', 'taskId', 'retired', 'ledgerRevision'] });
  const binding = v ? parseGeneralImageCollectionExecutionBinding(v.collectionBinding) : null;
  return v && binding && id(v.taskId) && v.retired === true && count(v.ledgerRevision) && v.ledgerRevision > 0 ? { collectionBinding: binding, taskId: v.taskId, retired: true, ledgerRevision: v.ledgerRevision } : null;
}
const entry = (value: unknown): value is string => text(value, 180) && value !== '.' && value !== '..' && !/[\\/\u0000-\u001f]/.test(value);
export function parseGeneralImageCollectionDeliveryIntent(value: unknown): GeneralImageCollectionDeliveryIntent | null {
  const v = readExactDataRecord(value, { required: ['collectionId', 'memberId', 'attemptId', 'resultDigest', 'destinationId', 'directoryName', 'entryName', 'candidatePngDigest', 'pngBytes', 'intentId'] });
  return v && id(v.collectionId) && id(v.memberId) && id(v.attemptId) && hash(v.resultDigest) && id(v.destinationId) && entry(v.directoryName) && entry(v.entryName) && v.entryName.endsWith('.png') && hash(v.candidatePngDigest) && count(v.pngBytes, LIMIT.pixelBytes) && v.pngBytes > 0 && id(v.intentId)
    ? { collectionId: v.collectionId, memberId: v.memberId, attemptId: v.attemptId, resultDigest: v.resultDigest, destinationId: v.destinationId, directoryName: v.directoryName, entryName: v.entryName, candidatePngDigest: v.candidatePngDigest, pngBytes: v.pngBytes, intentId: v.intentId } : null;
}
export function parseGeneralImageCollectionDeliveryObservation(value: unknown): GeneralImageCollectionDeliveryObservation | null {
  const v = readExactDataRecord(value, { required: ['intent', 'observedPngDigest', 'observedBytes'] });
  const intent = v ? parseGeneralImageCollectionDeliveryIntent(v.intent) : null;
  return v && intent && v.observedPngDigest === intent.candidatePngDigest && v.observedBytes === intent.pngBytes ? { intent, observedPngDigest: intent.candidatePngDigest, observedBytes: intent.pngBytes } : null;
}
export function digestGeneralImageCollectionReviewReceipt(turn: GeneralImageModelTurnResult, context: Readonly<{ sourcePixelDigest: string; candidatePixelDigest: string; visualRequirementsDigest: string; preparation?: GeneralImageMethodRegionPreparationSummary; referenceSetDigest?: string }>): Promise<string> {
  const parsed = parseGeneralImageModelTurnResult(turn);
  if (context.referenceSetDigest !== undefined && !hash(context.referenceSetDigest)) throw new Error('Invalid collection reference evidence.');
  if (!parsed || parsed.proposal.kind !== 'critique' || !hash(context.sourcePixelDigest) || !hash(context.candidatePixelDigest) || !hash(context.visualRequirementsDigest)) throw new Error('Invalid collection review evidence.');
  return sha256Text(canonicalStableJson({ receipt: parsed.receipt, proposal: parsed.proposal, sourcePixelDigest: context.sourcePixelDigest, candidatePixelDigest: context.candidatePixelDigest, visualRequirementsDigest: context.visualRequirementsDigest, ...(context.preparation ? { preparation: context.preparation } : {}), ...(context.referenceSetDigest === undefined ? {} : { referenceSetDigest: context.referenceSetDigest }) }, BUDGET), { domain: 'general-image-collection-review-v1' });
}

export async function verifyGeneralImageCollectionResultIdentity(value: GeneralImageCollectionResultIdentity, manifest: GeneralImageCollectionManifest, checkedParent?: GeneralImageCollectionReceipt): Promise<boolean> {
  const parsed = parseGeneralImageCollectionResultIdentity(value);
  const member = manifest.members.find(member => member.memberId === parsed?.memberId);
  if (!parsed || member?.kind !== 'image' || parsed.collectionId !== manifest.collectionId || parsed.manifestDigest !== await digestGeneralImageCollectionManifest(manifest) || parsed.methodContentDigest !== manifest.method.contentDigest
    || parsed.sourceOriginalSha256 !== member.source.originalSha256 || parsed.sourcePixelDigest !== member.source.sourcePixelDigest || parsed.invocationDigest !== member.invocationDigest || (parsed.serviceContextDigest ?? null) !== manifest.serviceContextDigest) return false;
  if (parsed.referenceSetDigest !== (manifest.sharedReference ? await digestGeneralImageCollectionReferenceSet(manifest.sharedReference) : undefined)) return false;
  const expectedRequirements = await sha256Text(canonicalStableJson(manifest.visualRequirements, BUDGET), { domain: 'general-image-collection-visual-requirements-v1' });
  if (parsed.visualRequirementsDigest !== expectedRequirements) return false;
  if (manifest.canaryPolicy.kind === 'sample-trial' && (!checkedParent || !await verifyGeneralImageCollectionReceipt(checkedParent, manifest) || parsed.executionEpoch > checkedParent.executionEpoch || getGeneralImageCollectionCanaryMemberId(manifest, checkedParent) === null)) return false;
  if (parsed.repair && !await verifyGeneralImageCollectionRepairProof(parsed.repair, manifest, member.memberId, checkedParent)) return false;
  if(manifest.method.definition.schema==='general-image-method-v4') {
    const preparation=parsed.preparation,policy=manifest.sharedReference;
    if(!policy||preparation?.proofRevision!==GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION||canonicalStableJson(preparation.model,BUDGET)!==canonicalStableJson(manifest.method.definition.regionPreparation.model,BUDGET))return false;
    const expected=projectGeneralImageCollectionReferenceWitness(policy,manifest.method.definition.referenceSlots[0]!.name);
    return!!expected&&canonicalStableJson(expected,BUDGET)===canonicalStableJson(preparation.referenceWitness,BUDGET)&&await digestGeneralImageMethodReferenceWitness(preparation.referenceWitness)===preparation.referenceWitnessDigest;
  }
  return manifest.method.definition.schema === 'general-image-method-v3'
    ? !!parsed.preparation && parsed.preparation.proofRevision!==GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION && canonicalStableJson(parsed.preparation.model, BUDGET) === canonicalStableJson(manifest.method.definition.regionPreparation.model, BUDGET)
    : parsed.preparation === undefined && parsed.resolvedInvocationDigest === undefined;
}
export async function verifyGeneralImageCollectionItemReceipt(value: GeneralImageCollectionItemReceipt, request: GeneralImageCollectionItemAdmission, manifest: GeneralImageCollectionManifest, checkedParent?: GeneralImageCollectionReceipt): Promise<boolean> {
  const parsed = parseGeneralImageCollectionItemReceipt(value);
  const member = manifest.members.find(member => member.memberId === request.memberId);
  if (!parsed || member?.kind !== 'image' || parsed.collectionId !== request.collectionId || parsed.manifestDigest !== request.manifestDigest || parsed.admissionId !== request.admissionId || parsed.executionEpoch !== request.executionEpoch || parsed.memberId !== request.memberId || parsed.attemptId !== request.attemptId || parsed.taskId !== request.taskId || parsed.ledgerId !== request.ledgerId || parsed.deadlineAt !== request.deadlineAt
    || canonicalStableJson(parsed.sourceIdentity, BUDGET) !== canonicalStableJson(member.source, BUDGET) || canonicalStableJson(request.sourceIdentity, BUDGET) !== canonicalStableJson(member.source, BUDGET)
    || parsed.methodContentDigest !== manifest.method.contentDigest || parsed.invocationDigest !== member.invocationDigest || parsed.manifestDigest !== await digestGeneralImageCollectionManifest(manifest)) return false;
  if (parsed.referenceSetDigest !== (manifest.sharedReference ? await digestGeneralImageCollectionReferenceSet(manifest.sharedReference) : undefined)) return false;
  if (manifest.canaryPolicy.kind === 'sample-trial' && (!checkedParent || !await verifyGeneralImageCollectionReceipt(checkedParent, manifest) || parsed.executionEpoch > checkedParent.executionEpoch || parsed.ledgerId !== checkedParent.ledgerId || parsed.executionEpoch === checkedParent.executionEpoch && parsed.admissionId !== checkedParent.admissionId)) return false;
  const canaryMemberId = getGeneralImageCollectionCanaryMemberId(manifest, checkedParent);
  return canaryMemberId !== null && parsed.isCanary === (canaryMemberId === member.memberId)
    && parsed.visualRequirementsDigest === await sha256Text(canonicalStableJson(manifest.visualRequirements, BUDGET), { domain: 'general-image-collection-visual-requirements-v1' });
}
