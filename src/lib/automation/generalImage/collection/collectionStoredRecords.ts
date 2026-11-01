import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { collectionHeaderKey, collectionItemKey, collectionSpoolKey, imageCollectionIdFromKey, imageCollectionMetadataBytes,
  imageCollectionProjectIdFromKey, IMAGE_COLLECTION_METADATA_LIMIT_BYTES, type ImageCollectionRows } from '@/lib/library/imageCollectionSchema';
import { COLLECTION_JSON_BUDGET } from './collectionGuards';
import { parseGeneralImageCollectionBudgets, parseGeneralImageCollectionDeliveryIntent, parseGeneralImageCollectionItemReceipt,
  parseGeneralImageCollectionItemResultReceipt, parseGeneralImageCollectionManifest, parseGeneralImageCollectionReceipt } from './collectionProtocol';
import type { GeneralImageCollectionBudgets, GeneralImageCollectionDeliveryIntent, GeneralImageCollectionDeliveryState,
  GeneralImageCollectionExecutionState, GeneralImageCollectionItemReceipt, GeneralImageCollectionItemResultReceipt,
  GeneralImageCollectionSourceIdentity } from './collectionTypes';
import type { GeneralImageCollectionFence, GeneralImageCollectionItemSnapshot, GeneralImageCollectionSnapshot } from './collectionStoreTypes';

export const ZERO_COLLECTION_BUDGET: GeneralImageCollectionBudgets = Object.freeze({ modelMicros: 0, imageMicros: 0, totalMicros: 0 });
export const META_ATTEMPT_BYTES = 64 * 1024;
export interface StoredCollectionHeader extends Omit<GeneralImageCollectionSnapshot, 'counts' | 'committedBytes' | 'reservedBytes' | 'metadataBytes' | 'heldBudget' | 'remainingBudget'> {
  readonly ownerLeaseEpoch: string; readonly metadataReservedBytes: number; readonly balanceRevision: number;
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
export function itemEnvelope(header: StoredCollectionHeader, item: StoredCollectionItem) { return { id: collectionItemKey(header.fence.projectId, header.fence.collectionId, item.memberId), storageVersion: 1, data: item }; }
export function collectionRowsFor(rows: ImageCollectionRows, projectId: string, collectionId: string): ImageCollectionRows {
  const owned = (values: readonly unknown[]) => values.filter(value => imageCollectionProjectIdFromKey(rowId(value)) === projectId && imageCollectionIdFromKey(rowId(value)) === collectionId);
  return { headers: owned(rows.headers), items: owned(rows.items), sources: owned(rows.sources), spool: owned(rows.spool) };
}
export function readStoredCollectionHeader(rows: ImageCollectionRows, projectId: string, collectionId: string): StoredCollectionHeader | null {
  const raw = findRow(rows.headers, collectionHeaderKey(projectId, collectionId));
  if (raw === undefined) return null;
  const envelope = readExactDataRecord(raw, { required: ['id', 'storageVersion', 'data'] });
  const data = envelope ? readExactDataRecord(envelope.data, { required: ['fence', 'revision', 'manifest', 'manifestDigest', 'createdAt', 'stopped', 'parentReceipt', 'retainedBudget', 'ledgerRevision', 'ownerLeaseEpoch', 'metadataReservedBytes', 'balanceRevision'] }) : null;
  if (!envelope || envelope.storageVersion !== 1 || !data) throw new Error('Corrupt collection header.');
  imageCollectionMetadataBytes(raw);
  const manifest = parseGeneralImageCollectionManifest(data.manifest); const fence = parseFence(data.fence);
  const parent = data.parentReceipt === null ? null : parseGeneralImageCollectionReceipt(data.parentReceipt);
  const retained = parseGeneralImageCollectionBudgets(data.retainedBudget);
  if (!manifest || manifest.collectionId !== collectionId || !fence || fence.projectId !== projectId || fence.collectionId !== collectionId
    || !collectionHash(data.manifestDigest) || !integer(data.revision) || data.revision < 1 || !integer(data.createdAt) || typeof data.stopped !== 'boolean'
    || !retained || data.parentReceipt !== null && !parent || !integer(data.metadataReservedBytes) || data.metadataReservedBytes > IMAGE_COLLECTION_METADATA_LIMIT_BYTES
    || !integer(data.ledgerRevision) || !integer(data.balanceRevision) || data.balanceRevision > data.ledgerRevision || !collectionId(data.ownerLeaseEpoch)) throw new Error('Corrupt collection header.');
  if (parent) {
    const eligible = manifest.members.filter(member => member.kind === 'image');
    if (parent.collectionId !== collectionId || parent.manifestDigest !== data.manifestDigest || parent.ledgerRevision > data.ledgerRevision
      || parent.ledgerRevision > data.balanceRevision || parent.canaryMemberId !== eligible[0]?.memberId
      || parent.authorizedMemberIds.some(id => !eligible.some(member => member.memberId === id))) throw new Error('Corrupt collection parent binding.');
  } else if (data.ledgerRevision !== 0 || data.balanceRevision !== 0 || !sameData(retained, ZERO_COLLECTION_BUDGET)) throw new Error('Corrupt collection accounting origin.');
  return { fence, revision: data.revision, manifest, manifestDigest: data.manifestDigest, createdAt: data.createdAt, stopped: data.stopped,
    parentReceipt: parent, retainedBudget: retained, ledgerRevision: data.ledgerRevision, balanceRevision: data.balanceRevision,
    ownerLeaseEpoch: data.ownerLeaseEpoch, metadataReservedBytes: data.metadataReservedBytes };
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
  const envelope = readExactDataRecord(raw, { required: ['id', 'storageVersion', 'data'] });
  const item = envelope ? readExactDataRecord(envelope.data, { required: itemKeys, optional: ['preparation'] }) : null;
  if (!envelope || envelope.storageVersion !== 1 || !item) throw new Error('Corrupt collection item.');
  imageCollectionMetadataBytes(raw);
  const executionState = parseExecutionState(item.executionState); const deliveryState = parseDeliveryState(item.deliveryState);
  const budget = parseGeneralImageCollectionBudgets(item.budget);
  const admission = item.admission === null ? null : parseGeneralImageCollectionItemReceipt(item.admission);
  const terminal = item.terminal === null ? null : parseGeneralImageCollectionItemResultReceipt(item.terminal);
  const deliveryIntent = item.deliveryIntent === null ? null : parseGeneralImageCollectionDeliveryIntent(item.deliveryIntent);
  const preparation = Object.hasOwn(item, 'preparation') ? parseGeneralImageMethodRegionPreparationSummary(item.preparation) : null;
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
      || item.active || item.reservedBytes !== 0 || deliveryState !== 'not-ready') throw new Error('Corrupt unsupported collection member.');
  } else {
    if (executionState === 'unsupported') throw new Error('Corrupt eligible collection member.');
    const parent = header.parentReceipt;
    if (admission && (!parent || admission.collectionId !== header.fence.collectionId || admission.manifestDigest !== header.manifestDigest || admission.memberId !== member.memberId
      || admission.attemptId !== item.attemptId || admission.taskId !== item.taskId || admission.deadlineAt !== item.deadlineAt || admission.ledgerId !== parent.ledgerId
      || admission.ledgerRevision > header.ledgerRevision || admission.executionEpoch > parent.executionEpoch
      || admission.executionEpoch === parent.executionEpoch && admission.admissionId !== parent.admissionId
      || !sameSource(admission.sourceIdentity, member.source) || admission.methodContentDigest !== header.manifest.method.contentDigest || admission.invocationDigest !== member.invocationDigest
      || !sameData(admission.budgets, budget) || admission.isCanary !== (parent.canaryMemberId === member.memberId))) throw new Error('Corrupt collection admission binding.');
    if (terminal && (!admission || terminal.taskId !== item.taskId || terminal.ledgerId !== admission.ledgerId || terminal.ledgerRevision < admission.ledgerRevision || terminal.ledgerRevision > header.ledgerRevision
      || !sameData(terminal.collectionBinding, { collectionId: admission.collectionId, manifestDigest: admission.manifestDigest, admissionId: admission.admissionId, executionEpoch: admission.executionEpoch, memberId: admission.memberId, attemptId: admission.attemptId }))) throw new Error('Corrupt collection terminal binding.');
    const result = terminal?.result;
    if (result && (result.sourceOriginalSha256 !== member.source.originalSha256 || result.sourcePixelDigest !== member.source.sourcePixelDigest
      || result.methodContentDigest !== header.manifest.method.contentDigest || result.invocationDigest !== member.invocationDigest
      || result.visualRequirementsDigest !== admission?.visualRequirementsDigest || (result.serviceContextDigest ?? null) !== header.manifest.serviceContextDigest)) throw new Error('Corrupt collection result binding.');
    if (preparation && (header.manifest.method.definition.schema !== 'general-image-method-v3' || preparation.methodContentDigest !== header.manifest.method.contentDigest
      || preparation.originalInvocationDigest !== member.invocationDigest || preparation.sourceDigest !== member.source.sourcePixelDigest
      || preparation.sourceSha256 !== member.source.sourcePixelDigest || !sameData(preparation.model, header.manifest.method.definition.regionPreparation.model))) throw new Error('Corrupt collection preparation binding.');
    if (result && (header.manifest.method.definition.schema === 'general-image-method-v3' ? !preparation || !sameData(preparation, result.preparation) : result.preparation !== undefined)) throw new Error('Corrupt collection preparation result.');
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
    overlayPngDigest: item.overlayPngDigest as string | null, ...(preparation ? { preparation } : {}) };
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
    result: item.terminal?.result ?? null, ...(item.preparation ? { preparation: item.preparation } : {}), reason: item.reason, deliveryIntent: item.deliveryIntent };
}
