import { parseFiniteQualityRetention, finiteQualityRetentionBytes, GENERAL_IMAGE_FINITE_QUALITY_MAX_BYTES } from '@/lib/automation/generalImage/finiteQualityStorage';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { isExactDataRecord } from '@/lib/automation/guards';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseStoredCollectionPreparation } from './collectionPreparationStorage';
import { collectionHeaderKey, collectionItemKey, collectionSpoolKey, imageCollectionIdFromKey, imageCollectionMetadataBytes,
  imageCollectionProjectIdFromKey, IMAGE_COLLECTION_METADATA_LIMIT_BYTES, type ImageCollectionRows } from '@/lib/library/imageCollectionSchema';
import { COLLECTION_JSON_BUDGET } from './collectionGuards';
import { parseStoredCollectionReference, type GeneralImageCollectionStoredReference } from './collectionReferenceStorage';
import { parseStoredCollectionSelection, type GeneralImageCollectionStoredSelection } from './collectionSampleStorage';
import { parseGeneralImageCollectionRepairNegative, parseGeneralImageCollectionRepairProposal, parseGeneralImageCollectionRepairTrace } from './collectionRepairProtocol';
import { GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS, type GeneralImageCollectionRepairTrace } from './collectionRepairTypes';
import { parseGeneralImageCollectionBudgets, parseGeneralImageCollectionDeliveryIntent, parseGeneralImageCollectionItemReceipt,
  parseGeneralImageCollectionItemResultReceipt, parseGeneralImageCollectionManifest, parseGeneralImageCollectionReceipt } from './collectionProtocol';
import type { GeneralImageCollectionBudgets, GeneralImageCollectionDeliveryIntent, GeneralImageCollectionDeliveryState,
  GeneralImageCollectionExecutionState, GeneralImageCollectionItemReceipt, GeneralImageCollectionItemResultReceipt,
  GeneralImageCollectionSourceIdentity } from './collectionTypes';
import type { GeneralImageCollectionFence, GeneralImageCollectionItemSnapshot, GeneralImageCollectionSnapshot } from './collectionStoreTypes';

export const ZERO_COLLECTION_BUDGET: GeneralImageCollectionBudgets = Object.freeze({ modelMicros: 0, imageMicros: 0, totalMicros: 0 });
export const META_ATTEMPT_BYTES = 64 * 1024;
export const GENERAL_IMAGE_COLLECTION_REPAIR_ENCODING = 'general-image-collection-repair-compact-v1' as const;
export interface StoredCollectionHeader extends Omit<GeneralImageCollectionSnapshot, 'counts' | 'committedBytes' | 'reservedBytes' | 'metadataBytes' | 'heldBudget' | 'remainingBudget'> {
  readonly ownerLeaseEpoch: string; readonly metadataReservedBytes: number; readonly balanceRevision: number;
  readonly selection?: GeneralImageCollectionStoredSelection;
  readonly reference?: GeneralImageCollectionStoredReference;
}
export interface CollectionAttemptTombstone {
  readonly attemptId: string; readonly taskId: string; readonly executionEpoch: number;
  readonly dispatch: 'never-dispatched' | 'dispatched' | 'unknown'; readonly outcome: string; readonly ledgerRevision: number;
}
export interface StoredCollectionItem extends Omit<GeneralImageCollectionItemSnapshot, 'member' | 'result'> {
  readonly index: number; readonly active: boolean; readonly reservedBytes: number; readonly metadataHoldBytes: number;
  readonly budget: GeneralImageCollectionBudgets; readonly admission: GeneralImageCollectionItemReceipt | null;
  readonly terminal: GeneralImageCollectionItemResultReceipt | null; readonly attempts: readonly CollectionAttemptTombstone[];
  readonly deliveryHistory: readonly GeneralImageCollectionDeliveryIntent[]; readonly leaseEpoch: string | null;
  readonly repair?: GeneralImageCollectionRepairTrace;
  readonly reviewPreview?: unknown;
  readonly sourcePngDigest: string | null; readonly previewPngDigest: string | null; readonly overlayPngDigest: string | null;
}
export interface StoredCollectionSpool { readonly id: string; readonly storageVersion: 1; readonly sourcePng: Blob | null; readonly resultPng: Blob | null; readonly previewPng: Blob | null; readonly overlayPng: Blob | null }
export const collectionId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
export const collectionHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const nullableId = (value: unknown): value is string | null => value === null || collectionId(value);
const nullableHash = (value: unknown): value is string | null => value === null || collectionHash(value);
const text = (value: unknown, maximum: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= maximum;
const sameData = (a: unknown, b: unknown): boolean => canonicalStableJson(a, COLLECTION_JSON_BUDGET) === canonicalStableJson(b, COLLECTION_JSON_BUDGET);
const fenceKeys = ['projectId', 'projectIncarnation', 'collectionId', 'forgetEpoch', 'eraseEpoch', 'collectionEpoch', 'generation'] as const;
function parseFence(value: unknown): GeneralImageCollectionFence | null {
  const v = readExactDataRecord(value, { required: fenceKeys });
  return v && collectionId(v.projectId) && collectionId(v.projectIncarnation) && collectionId(v.collectionId) && collectionId(v.collectionEpoch)
    && nullableId(v.forgetEpoch) && nullableId(v.eraseEpoch) && integer(v.generation) && v.generation > 0
    ? { projectId: v.projectId, projectIncarnation: v.projectIncarnation, collectionId: v.collectionId, forgetEpoch: v.forgetEpoch, eraseEpoch: v.eraseEpoch, collectionEpoch: v.collectionEpoch, generation: v.generation } : null;
}
export const sameCollectionFence = (a: GeneralImageCollectionFence, b: GeneralImageCollectionFence): boolean => {
  const left = parseFence(a); const right = parseFence(b);
  return !!left && !!right && fenceKeys.every(key => left[key] === right[key]);
};
export function validCollectionFence(value: unknown): value is GeneralImageCollectionFence { return parseFence(value) !== null; }

function rowId(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, 'id');
  return descriptor && 'value' in descriptor ? descriptor.value : undefined;
}
function findRow(values: readonly unknown[], id: string): unknown {
  const found = values.filter(value => rowId(value) === id);
  if (found.length > 1) throw new Error('Duplicate collection record.');
  return found[0];
}
export function collectionEpoch(rows: readonly unknown[], key: string): string | null {
  const row = findRow(rows, key);
  if (row === undefined) return null;
  const v = readExactDataRecord(row, { required: ['id', 'epoch'] });
  if (!v || !collectionId(v.epoch)) throw new Error('Corrupt collection lifecycle.');
  return v.epoch;
}
export function headerEnvelope(header: StoredCollectionHeader) { return { id: collectionHeaderKey(header.fence.projectId, header.fence.collectionId), storageVersion: 1, data: header }; }
function checkedCompactRepair(value: unknown, ready = false): GeneralImageCollectionRepairTrace {
  const repair = parseGeneralImageCollectionRepairTrace(value);
  const stored = ready && repair?.phase === 'repair-executed' ? repair.variant : repair;
  if (!repair || imageCollectionMetadataBytes({ repairEncoding: GENERAL_IMAGE_COLLECTION_REPAIR_ENCODING, repair: stored }) > GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS.metadataBytes) throw new Error('Corrupt collection repair metadata.');
  return repair;
}
function resultRepair(value: unknown): boolean {
  return isExactDataRecord(value) && isExactDataRecord(value.result) && Object.hasOwn(value.result, 'repair');
}
function inlineRepair(value: unknown): boolean {
  return isExactDataRecord(value) && (Object.hasOwn(value, 'repair') || resultRepair(value));
}
/** Compact storage retains one proof; the item inspection trace is derived in memory for accepted results. */
export function itemEnvelope(header: StoredCollectionHeader, item: StoredCollectionItem) {
  const envelope = { id: collectionItemKey(header.fence.projectId, header.fence.collectionId, item.memberId), storageVersion: 1 };
  if (!Object.hasOwn(item, 'repair')) {
    if (inlineRepair(item.terminal)) throw new Error('Collection repair trace is missing.');
    return { ...envelope, data: item };
  }
  const terminal = item.terminal;
  const repair = checkedCompactRepair(item.repair, terminal?.result !== null && terminal?.result !== undefined);
  if (!terminal) return { ...envelope, repairEncoding: GENERAL_IMAGE_COLLECTION_REPAIR_ENCODING, data: { ...item, repair } };
  if (terminal.result) {
    if (Object.hasOwn(terminal, 'repair') || repair.phase !== 'repair-executed' || !terminal.result.repair || !sameData(terminal.result.repair, repair.variant)) throw new Error('Conflicting collection result repair.');
    const { repair: _itemRepair, ...data } = item;
    return { ...envelope, repairEncoding: GENERAL_IMAGE_COLLECTION_REPAIR_ENCODING, data };
  }
  if (!terminal.repair || !sameData(terminal.repair, repair)) throw new Error('Conflicting collection repair copies.');
  const { repair: _terminalRepair, ...receipt } = terminal;
  return { ...envelope, repairEncoding: GENERAL_IMAGE_COLLECTION_REPAIR_ENCODING, data: { ...item, repair, terminal: receipt } };
}
function expandedRepairTerminal(value: unknown, repair: GeneralImageCollectionRepairTrace): unknown {
  if (value === null) return null;
  if (!isExactDataRecord(value) || inlineRepair(value) || value.result !== null) throw new Error('Duplicate stored collection repair.');
  return { ...value, repair };
}
export function collectionRowsFor(rows: ImageCollectionRows, projectId: string, collectionId: string): ImageCollectionRows {
  const owned = (values: readonly unknown[]) => values.filter(value => imageCollectionProjectIdFromKey(rowId(value)) === projectId && imageCollectionIdFromKey(rowId(value)) === collectionId);
  return { headers: owned(rows.headers), items: owned(rows.items), sources: owned(rows.sources), spool: owned(rows.spool) };
}
export function readStoredCollectionHeader(rows: ImageCollectionRows, projectId: string, collectionKey: string): StoredCollectionHeader | null {
  const raw = findRow(rows.headers, collectionHeaderKey(projectId, collectionKey));
  if (raw === undefined) return null;
  const envelope = readExactDataRecord(raw, { required: ['id', 'storageVersion', 'data'] });
  const data = envelope ? readExactDataRecord(envelope.data, { required: ['fence', 'revision', 'manifest', 'manifestDigest', 'createdAt', 'stopped', 'parentReceipt', 'retainedBudget', 'ledgerRevision', 'ownerLeaseEpoch', 'metadataReservedBytes', 'balanceRevision'], optional: ['selection', 'reference'] }) : null;
  if (!envelope || envelope.storageVersion !== 1 || !data) throw new Error('Corrupt collection header.');
  imageCollectionMetadataBytes(raw);
  const manifest = parseGeneralImageCollectionManifest(data.manifest); const fence = parseFence(data.fence);
  const parent = data.parentReceipt === null ? null : parseGeneralImageCollectionReceipt(data.parentReceipt);
  const retained = parseGeneralImageCollectionBudgets(data.retainedBudget);
  if (!manifest || manifest.collectionId !== collectionKey || !fence || fence.projectId !== projectId || fence.collectionId !== collectionKey
    || !collectionHash(data.manifestDigest) || !integer(data.revision) || data.revision < 1 || !integer(data.createdAt) || typeof data.stopped !== 'boolean'
    || !retained || data.parentReceipt !== null && !parent || !integer(data.metadataReservedBytes) || data.metadataReservedBytes > IMAGE_COLLECTION_METADATA_LIMIT_BYTES
    || !integer(data.ledgerRevision) || !integer(data.balanceRevision) || data.balanceRevision > data.ledgerRevision || !collectionId(data.ownerLeaseEpoch)) throw new Error('Corrupt collection header.');
  const sampled = manifest.canaryPolicy.kind === 'sample-trial'; const hasSelection = Object.hasOwn(data, 'selection');
  const selection = hasSelection ? parseStoredCollectionSelection(data.selection, manifest, parent) : null;
  if ((sampled ? !selection : hasSelection || parent?.selection !== undefined) || selection?.status === 'blocked' && !data.stopped) throw new Error('Corrupt collection selection history.');
  const hasReference = Object.hasOwn(data, 'reference');
  const reference = hasReference && manifest.sharedReference ? parseStoredCollectionReference(data.reference, manifest.sharedReference, parent) : null;
  if (manifest.sharedReference ? !reference : hasReference) throw new Error('Corrupt collection reference history.');
  if (reference?.lastRegistration && (reference.lastRegistration.collectionId !== collectionKey || reference.lastRegistration.manifestDigest !== data.manifestDigest)) throw new Error('Corrupt collection reference registration binding.');
  if (parent) {
    const eligible = manifest.members.filter(member => member.kind === 'image');
    if (parent.collectionId !== collectionKey || parent.manifestDigest !== data.manifestDigest || parent.ledgerRevision > data.ledgerRevision
      || parent.ledgerRevision > data.balanceRevision || !sampled && parent.canaryMemberId !== eligible[0]?.memberId
      || sampled && (parent.selection?.state === 'selected' ? !eligible.some(member => member.memberId === parent.canaryMemberId)
        : parent.canaryMemberId !== null || parent.continued || parent.authorizedMemberIds.length !== 0)
      || parent.authorizedMemberIds.some(id => !eligible.some(member => member.memberId === id))) throw new Error('Corrupt collection parent binding.');
  } else if (data.ledgerRevision !== 0 || data.balanceRevision !== 0 || !sameData(retained, ZERO_COLLECTION_BUDGET)) throw new Error('Corrupt collection accounting origin.');
  return { fence, revision: data.revision, manifest, manifestDigest: data.manifestDigest, createdAt: data.createdAt, stopped: data.stopped,
    parentReceipt: parent, retainedBudget: retained, ledgerRevision: data.ledgerRevision, balanceRevision: data.balanceRevision,
    ownerLeaseEpoch: data.ownerLeaseEpoch, metadataReservedBytes: data.metadataReservedBytes, ...(selection ? { selection } : {}), ...(reference ? { reference } : {}) };
}
function parseExecutionState(value: unknown): GeneralImageCollectionExecutionState | null {
  switch (value) { case 'unattempted': case 'admitted': case 'preparing': case 'executing': case 'reviewing': case 'ready': case 'needs-repair': case 'unresolved': case 'unsupported': return value; default: return null; }
}
function parseDeliveryState(value: unknown): GeneralImageCollectionDeliveryState | null {
  switch (value) { case 'not-ready': case 'awaiting-destination': case 'write-intent': case 'written': case 'delivery-uncertain': case 'handoff-requested': return value; default: return null; }
}
function parseAttempt(value: unknown): CollectionAttemptTombstone | null {
  const v = readExactDataRecord(value, { required: ['attemptId', 'taskId', 'executionEpoch', 'dispatch', 'outcome', 'ledgerRevision'] });
  return v && collectionId(v.attemptId) && collectionId(v.taskId) && integer(v.executionEpoch) && v.executionEpoch > 0
    && (v.dispatch === 'never-dispatched' || v.dispatch === 'dispatched' || v.dispatch === 'unknown') && text(v.outcome, 240) && integer(v.ledgerRevision)
    ? { attemptId: v.attemptId, taskId: v.taskId, executionEpoch: v.executionEpoch, dispatch: v.dispatch, outcome: v.outcome, ledgerRevision: v.ledgerRevision } : null;
}
function sameSource(a: GeneralImageCollectionSourceIdentity, b: GeneralImageCollectionSourceIdentity): boolean {
  return a.originalSha256 === b.originalSha256 && a.sourcePixelDigest === b.sourcePixelDigest && a.width === b.width && a.height === b.height && a.encodedBytes === b.encodedBytes && a.decodeRevision === b.decodeRevision;
}
const itemKeys = ['memberId', 'name', 'revision', 'executionState', 'deliveryState', 'sourceRequired', 'attemptId', 'taskId', 'deadlineAt', 'reason', 'deliveryIntent', 'index', 'active', 'reservedBytes', 'metadataHoldBytes', 'budget', 'admission', 'terminal', 'attempts', 'deliveryHistory', 'leaseEpoch', 'sourcePngDigest', 'previewPngDigest', 'overlayPngDigest'] as const;
function parseItem(raw: unknown, header: StoredCollectionHeader, index: number): StoredCollectionItem {
  const member = header.manifest.members[index]!;
  const envelope = readExactDataRecord(raw, { required: ['id', 'storageVersion', 'data'], optional: ['repairEncoding'] });
  const item = envelope ? readExactDataRecord(envelope.data, { required: itemKeys, optional: ['preparation', 'repair', 'reviewPreview', 'qualityEvidence', 'qualityReviewContext', 'qualityEvidenceOmission'] }) : null;
  if (!envelope || envelope.storageVersion !== 1 || !item) throw new Error('Corrupt collection item.');
  imageCollectionMetadataBytes(raw);
  const executionState = parseExecutionState(item.executionState); const deliveryState = parseDeliveryState(item.deliveryState);
  const budget = parseGeneralImageCollectionBudgets(item.budget);
  const admission = item.admission === null ? null : parseGeneralImageCollectionItemReceipt(item.admission);
  const hasTrace = Object.hasOwn(item, 'repair'); const hasResultProof = resultRepair(item.terminal);
  const tagged = Object.hasOwn(envelope, 'repairEncoding');
  if (tagged ? envelope.repairEncoding !== GENERAL_IMAGE_COLLECTION_REPAIR_ENCODING || hasTrace === hasResultProof : hasTrace || inlineRepair(item.terminal)) throw new Error('Corrupt collection repair encoding.');
  let repair: GeneralImageCollectionRepairTrace | null = null;
  let terminalValue = item.terminal;
  if (hasTrace) { repair = checkedCompactRepair(item.repair); terminalValue = expandedRepairTerminal(item.terminal, repair); }
  else if (hasResultProof) {
    if (!isExactDataRecord(item.terminal) || Object.hasOwn(item.terminal, 'repair') || !isExactDataRecord(item.terminal.result)) throw new Error('Duplicate stored collection repair.');
    repair = checkedCompactRepair({ phase: 'repair-executed', variant: item.terminal.result.repair }, true);
  }
  const terminal = terminalValue === null ? null : parseGeneralImageCollectionItemResultReceipt(terminalValue);
  const deliveryIntent = item.deliveryIntent === null ? null : parseGeneralImageCollectionDeliveryIntent(item.deliveryIntent);
  const hasQuality = ['qualityEvidence', 'qualityReviewContext', 'qualityEvidenceOmission'].some(key => Object.hasOwn(item, key));
  if (hasQuality && (member.kind !== 'image' || executionState !== 'ready' || !terminal?.result || typeof item.taskId !== 'string')) throw new Error('Corrupt collection quality binding.');
  const quality = hasQuality ? parseFiniteQualityRetention(item, { taskId: item.taskId as string, sourcePixelDigest: member.kind === 'image' ? member.source.sourcePixelDigest : '', candidatePixelDigest: terminal!.result!.candidatePixelDigest, width: member.kind === 'image' ? member.source.width : 0, height: member.kind === 'image' ? member.source.height : 0, requirements: header.manifest.visualRequirements }) : {};
  if (finiteQualityRetentionBytes(quality) > GENERAL_IMAGE_FINITE_QUALITY_MAX_BYTES) throw new Error('Corrupt collection quality capacity.');
  const preparation = Object.hasOwn(item, 'preparation') ? parseStoredCollectionPreparation(item.preparation, header.manifest, member) : null;
  // Metadata capacity bounds history cardinality; no compact outcome or uncertain write is evicted to make room.
  const attempts = readDenseDataArray(item.attempts, IMAGE_COLLECTION_METADATA_LIMIT_BYTES)?.map(parseAttempt);
  const deliveryHistory = readDenseDataArray(item.deliveryHistory, IMAGE_COLLECTION_METADATA_LIMIT_BYTES)?.map(parseGeneralImageCollectionDeliveryIntent);
  if (item.memberId !== member.memberId || item.index !== member.index || !integer(item.revision) || item.revision < 1 || !text(item.name, 240)
    || !executionState || !deliveryState || typeof item.active !== 'boolean' || item.active !== ['admitted', 'preparing', 'executing', 'reviewing'].includes(executionState)
    || typeof item.sourceRequired !== 'boolean' || !integer(item.reservedBytes) || item.reservedBytes > 128 * 1024 * 1024
    || !integer(item.metadataHoldBytes) || item.metadataHoldBytes > IMAGE_COLLECTION_METADATA_LIMIT_BYTES || !budget
    || !(item.reason === null || text(item.reason, 240)) || !nullableId(item.attemptId) || !nullableId(item.taskId) || !nullableId(item.leaseEpoch)
    || !(item.deadlineAt === null || integer(item.deadlineAt) && item.deadlineAt > 0) || ![item.sourcePngDigest, item.previewPngDigest, item.overlayPngDigest].every(nullableHash)
    || !attempts || attempts.some(value => value === null) || !deliveryHistory || deliveryHistory.some(value => value === null)
    || item.admission !== null && !admission || item.terminal !== null && !terminal || item.deliveryIntent !== null && !deliveryIntent
    || Object.hasOwn(item, 'preparation') && !preparation) throw new Error('Corrupt collection item.');
  const parsedAttempts = attempts as CollectionAttemptTombstone[]; const parsedHistory = deliveryHistory as GeneralImageCollectionDeliveryIntent[];
  const hasAttempt = item.attemptId !== null;
  if (hasAttempt !== (item.taskId !== null) || hasAttempt !== (item.deadlineAt !== null) || item.active && (!hasAttempt || item.leaseEpoch === null || terminal)
    || executionState === 'unattempted' && hasAttempt || executionState === 'ready' && terminal?.outcome !== 'ready'
    || terminal && terminal.outcome !== executionState
    || deliveryState !== 'not-ready' && !terminal?.result
    || ['write-intent', 'written', 'delivery-uncertain'].includes(deliveryState) && !deliveryIntent
    || deliveryIntent && ['not-ready', 'awaiting-destination'].includes(deliveryState)) throw new Error('Corrupt collection item state.');
  if (member.kind === 'unsupported') {
    if (executionState !== 'unsupported' || hasAttempt || admission || terminal || preparation || deliveryIntent || parsedAttempts.length || parsedHistory.length
      || item.active || item.reservedBytes !== 0 || repair || deliveryState !== 'not-ready') throw new Error('Corrupt unsupported collection member.');
  } else {
    if (executionState === 'unsupported') throw new Error('Corrupt eligible collection member.');
    const parent = header.parentReceipt;
    const referenceSetDigest = header.manifest.sharedReference ? header.reference?.referenceSetDigest : undefined;
    if (header.manifest.sharedReference && !referenceSetDigest || admission && admission.referenceSetDigest !== referenceSetDigest
      || terminal && terminal.collectionBinding.referenceSetDigest !== referenceSetDigest || terminal?.result && terminal.result.referenceSetDigest !== referenceSetDigest) throw new Error('Corrupt collection reference binding.');
    if (header.manifest.canaryPolicy.kind === 'sample-trial' && (header.selection?.status !== 'selected' || parent?.selection?.state !== 'selected' || parent.canaryMemberId === null)
      && (item.active || hasAttempt || admission || terminal || parsedAttempts.length || repair || item.reservedBytes > 0
        || item.sourcePngDigest !== null || item.previewPngDigest !== null || item.overlayPngDigest !== null)) throw new Error('Unselected collection cannot contain child attempts.');
    if (admission && (!parent || admission.collectionId !== header.fence.collectionId || admission.manifestDigest !== header.manifestDigest || admission.memberId !== member.memberId
      || admission.attemptId !== item.attemptId || admission.taskId !== item.taskId || admission.deadlineAt !== item.deadlineAt || admission.ledgerId !== parent.ledgerId
      || admission.ledgerRevision > header.ledgerRevision || admission.executionEpoch > parent.executionEpoch
      || admission.executionEpoch === parent.executionEpoch && admission.admissionId !== parent.admissionId
      || !sameSource(admission.sourceIdentity, member.source) || admission.methodContentDigest !== header.manifest.method.contentDigest || admission.invocationDigest !== member.invocationDigest
      || !sameData(admission.budgets, budget) || admission.isCanary !== (parent.canaryMemberId === member.memberId))) throw new Error('Corrupt collection admission binding.');
    if (terminal && (!admission || terminal.taskId !== item.taskId || terminal.ledgerId !== admission.ledgerId || terminal.ledgerRevision < admission.ledgerRevision || terminal.ledgerRevision > header.ledgerRevision
      || !sameData(terminal.collectionBinding, { collectionId: admission.collectionId, manifestDigest: admission.manifestDigest, admissionId: admission.admissionId, executionEpoch: admission.executionEpoch, memberId: admission.memberId, attemptId: admission.attemptId, ...(referenceSetDigest ? { referenceSetDigest } : {}) }))) throw new Error('Corrupt collection terminal binding.');
    if (repair) {
      const policy = header.manifest.numericRepair; const definition = header.manifest.method.definition;
      if (!policy || header.manifest.sharedReference || (definition.schema === 'general-image-method-v3' || definition.schema === 'general-image-method-v4') || definition.artifact.kind !== 'python' || definition.referenceSlots.length !== 0
        || member.invocation.targetRegionId !== undefined || member.invocation.referenceBindings.length !== 0 || !admission || admission.isCanary
        || parent?.canaryMemberId === member.memberId || preparation) throw new Error('Ineligible collection repair history.');
      const negative = 'variant' in repair ? repair.variant.negative : repair.negative;
      if (!parseGeneralImageCollectionRepairNegative(negative, header.manifest.visualRequirements)) throw new Error('Corrupt collection repair negative criteria.');
      const proposal = repair.phase === 'declined' ? repair.proposalReceipt : repair.phase === 'variant-issued' || repair.phase === 'repair-executed' ? repair.variant.proposalReceipt : null;
      if (proposal && (proposal.taskId !== item.taskId || proposal.policyId !== header.manifest.routingPolicy.policyId || proposal.model !== header.manifest.routingPolicy.routine.model
        || proposal.reservedMicros !== header.manifest.routingPolicy.routine.maxCostMicrosPerCall)) throw new Error('Corrupt collection repair proposal binding.');
      if (repair.phase === 'variant-issued' || repair.phase === 'repair-executed') {
        const proof = repair.variant;
        const changes = parseGeneralImageCollectionRepairProposal({ kind: 'adjust', changes: proof.changes, reason: null }, policy, definition, member.invocation);
        if (proof.sourcePixelDigest !== member.source.sourcePixelDigest || proof.methodContentDigest !== header.manifest.method.contentDigest || proof.originalInvocationDigest !== member.invocationDigest
          || proof.deadlineAt !== item.deadlineAt || changes?.kind !== 'adjust') throw new Error('Corrupt collection repair variant binding.');
      }
      if (terminal && (terminal.outcome === 'ready' && repair.phase !== 'repair-executed'
        || repair.phase === 'variant-issued' && terminal.outcome !== 'unresolved')) throw new Error('Corrupt collection repair terminal phase.');
    }
    const result = terminal?.result;
    if (result && (result.sourceOriginalSha256 !== member.source.originalSha256 || result.sourcePixelDigest !== member.source.sourcePixelDigest
      || result.methodContentDigest !== header.manifest.method.contentDigest || result.invocationDigest !== member.invocationDigest
      || result.visualRequirementsDigest !== admission?.visualRequirementsDigest || (result.serviceContextDigest ?? null) !== header.manifest.serviceContextDigest)) throw new Error('Corrupt collection result binding.');
    if (result && ((header.manifest.method.definition.schema === 'general-image-method-v3' || header.manifest.method.definition.schema === 'general-image-method-v4')
      ? !preparation || !sameData(preparation, result.preparation) : result.preparation !== undefined)) throw new Error('Corrupt collection preparation result.');
    if (parsedAttempts.some((attempt, position) => attempt.ledgerRevision > header.ledgerRevision || !parent || attempt.executionEpoch > parent.executionEpoch
      || position > 0 && (attempt.executionEpoch < parsedAttempts[position - 1]!.executionEpoch || attempt.ledgerRevision < parsedAttempts[position - 1]!.ledgerRevision))
      || new Set(parsedAttempts.map(attempt => attempt.attemptId)).size !== parsedAttempts.length || new Set(parsedAttempts.map(attempt => attempt.taskId)).size !== parsedAttempts.length) throw new Error('Corrupt collection attempt history.');
    const intents = [...parsedHistory, ...(deliveryIntent ? [deliveryIntent] : [])];
    if (intents.some(intent => !result || intent.collectionId !== header.fence.collectionId || intent.memberId !== member.memberId || intent.attemptId !== item.attemptId || intent.candidatePngDigest !== result.candidatePngDigest)
      || new Set(parsedHistory.map(intent => intent.intentId)).size !== parsedHistory.length || deliveryIntent && parsedHistory.some(intent => intent.intentId === deliveryIntent.intentId)) throw new Error('Corrupt collection delivery binding.');
  }
  return { memberId: member.memberId, index: member.index, name: item.name, revision: item.revision, executionState, deliveryState,
    sourceRequired: item.sourceRequired, attemptId: item.attemptId, taskId: item.taskId, deadlineAt: item.deadlineAt, reason: item.reason, deliveryIntent,
    active: item.active, reservedBytes: item.reservedBytes, metadataHoldBytes: item.metadataHoldBytes, budget, admission, terminal, attempts: parsedAttempts,
    deliveryHistory: parsedHistory, leaseEpoch: item.leaseEpoch, sourcePngDigest: item.sourcePngDigest as string | null, previewPngDigest: item.previewPngDigest as string | null,
    overlayPngDigest: item.overlayPngDigest as string | null, ...quality, ...(preparation ? { preparation } : {}), ...(repair ? { repair } : {}), ...(Object.hasOwn(item, 'reviewPreview') ? { reviewPreview: item.reviewPreview } : {}) };
}
export function readStoredCollectionItems(rows: ImageCollectionRows, header: StoredCollectionHeader): readonly StoredCollectionItem[] {
  let bytes = imageCollectionMetadataBytes(headerEnvelope(header));
  return header.manifest.members.map((member, index) => {
    const raw = findRow(rows.items, collectionItemKey(header.fence.projectId, header.fence.collectionId, member.memberId));
    const item = parseItem(raw, header, index);
    bytes += imageCollectionMetadataBytes(raw);
    if (bytes > IMAGE_COLLECTION_METADATA_LIMIT_BYTES) throw new Error('Collection metadata capacity exceeded.');
    return item;
  });
}
export function readCollectionSpool(rows: ImageCollectionRows, header: StoredCollectionHeader, memberId: string): StoredCollectionSpool {
  const member = header.manifest.members.find(member => member.memberId === memberId);
  if (!member) throw new Error('Unknown collection member.');
  const id = collectionSpoolKey(header.fence.projectId, header.fence.collectionId, memberId);
  const value = findRow(rows.spool, id);
  if (value === undefined) return { id, storageVersion: 1, sourcePng: null, resultPng: null, previewPng: null, overlayPng: null };
  const v = readExactDataRecord(value, { required: ['id', 'storageVersion', 'sourcePng', 'resultPng', 'previewPng', 'overlayPng'] });
  const blob = (value: unknown, maximum: number): value is Blob | null => value === null || value instanceof Blob && value.size > 0 && value.size <= maximum && (value.type === '' || value.type === 'image/png');
  if (!v || v.storageVersion !== 1 || !blob(v.sourcePng, 32 * 1024 * 1024) || !blob(v.resultPng, 32 * 1024 * 1024)
    || !blob(v.previewPng, 272 * 1024) || !blob(v.overlayPng, 272 * 1024)
    || member.kind === 'unsupported' && [v.sourcePng, v.resultPng, v.previewPng, v.overlayPng].some(value => value !== null)) throw new Error('Corrupt collection pixel spool.');
  return { id, storageVersion: 1, sourcePng: v.sourcePng, resultPng: v.resultPng, previewPng: v.previewPng, overlayPng: v.overlayPng };
}
export function collectionItemSnapshot(header: StoredCollectionHeader, item: StoredCollectionItem): GeneralImageCollectionItemSnapshot {
  return { member: header.manifest.members[item.index]!, memberId: item.memberId, name: item.name, revision: item.revision, executionState: item.executionState,
    deliveryState: item.deliveryState, sourceRequired: item.sourceRequired, attemptId: item.attemptId, taskId: item.taskId, deadlineAt: item.deadlineAt,
    result: item.terminal?.result ?? null, ...(item.qualityEvidence ? { qualityEvidence: item.qualityEvidence, qualityReviewContext: item.qualityReviewContext } : {}), ...(item.qualityEvidenceOmission ? { qualityEvidenceOmission: item.qualityEvidenceOmission } : {}), ...(item.preparation ? { preparation: item.preparation } : {}), ...(item.repair ? { repair: item.repair } : {}), reason: item.reason, deliveryIntent: item.deliveryIntent };
}
