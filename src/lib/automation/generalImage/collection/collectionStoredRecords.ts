import { isRecord } from '@/lib/guards';
import { collectionHeaderKey, collectionItemKey, collectionSpoolKey, imageCollectionIdFromKey, imageCollectionProjectIdFromKey,
  type ImageCollectionRows } from '@/lib/library/imageCollectionSchema';
import { parseGeneralImageCollectionBudgets, parseGeneralImageCollectionDeliveryIntent, parseGeneralImageCollectionItemReceipt,
  parseGeneralImageCollectionItemResultReceipt, parseGeneralImageCollectionManifest, parseGeneralImageCollectionReceipt } from './collectionProtocol';
import type { GeneralImageCollectionBudgets, GeneralImageCollectionDeliveryIntent, GeneralImageCollectionItemReceipt,
  GeneralImageCollectionItemResultReceipt, GeneralImageCollectionReceipt } from './collectionTypes';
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
export const sameCollectionFence = (a: GeneralImageCollectionFence, b: GeneralImageCollectionFence): boolean => JSON.stringify(a) === JSON.stringify(b);
export function validCollectionFence(value: unknown): value is GeneralImageCollectionFence {
  return isRecord(value) && ['projectId', 'projectIncarnation', 'collectionId', 'collectionEpoch'].every(key => collectionId(value[key]))
    && (value.forgetEpoch === null || collectionId(value.forgetEpoch)) && (value.eraseEpoch === null || collectionId(value.eraseEpoch)) && integer(value.generation) && value.generation > 0;
}
export function collectionEpoch(rows: readonly unknown[], key: string): string | null {
  const row = rows.find(value => isRecord(value) && value.id === key);
  if (row === undefined) return null;
  if (!isRecord(row) || !collectionId(row.epoch)) throw new Error('Corrupt collection lifecycle.');
  return row.epoch;
}
export function headerEnvelope(header: StoredCollectionHeader) { return { id: collectionHeaderKey(header.fence.projectId, header.fence.collectionId), storageVersion: 1, data: header }; }
export function itemEnvelope(header: StoredCollectionHeader, item: StoredCollectionItem) { return { id: collectionItemKey(header.fence.projectId, header.fence.collectionId, item.memberId), storageVersion: 1, data: item }; }
export function collectionRowsFor(rows: ImageCollectionRows, projectId: string, collectionId: string): ImageCollectionRows {
  const owned = (values: readonly unknown[]) => values.filter(value => isRecord(value) && imageCollectionProjectIdFromKey(value.id) === projectId && imageCollectionIdFromKey(value.id) === collectionId);
  return { headers: owned(rows.headers), items: owned(rows.items), sources: owned(rows.sources), spool: owned(rows.spool) };
}
export function readStoredCollectionHeader(rows: ImageCollectionRows, projectId: string, collectionId: string): StoredCollectionHeader | null {
  const raw = rows.headers.find(value => isRecord(value) && value.id === collectionHeaderKey(projectId, collectionId));
  if (raw === undefined) return null;
  if (!isRecord(raw) || raw.storageVersion !== 1 || !isRecord(raw.data)) throw new Error('Corrupt collection header.');
  const data = raw.data; const manifest = parseGeneralImageCollectionManifest(data.manifest);
  const parent = data.parentReceipt === null ? null : parseGeneralImageCollectionReceipt(data.parentReceipt);
  const retained = parseGeneralImageCollectionBudgets(data.retainedBudget);
  if (!manifest || manifest.collectionId !== collectionId || !validCollectionFence(data.fence) || data.fence.projectId !== projectId || data.fence.collectionId !== collectionId
    || !collectionHash(data.manifestDigest) || !integer(data.revision) || data.revision < 1 || !integer(data.createdAt) || typeof data.stopped !== 'boolean'
    || !retained || data.parentReceipt !== null && !parent || !integer(data.metadataReservedBytes) || !integer(data.ledgerRevision) || !integer(data.balanceRevision)
    || !collectionId(data.ownerLeaseEpoch) || parent && (parent.collectionId !== collectionId || parent.manifestDigest !== data.manifestDigest)) throw new Error('Corrupt collection header.');
  return data as unknown as StoredCollectionHeader;
}
export function readStoredCollectionItems(rows: ImageCollectionRows, header: StoredCollectionHeader): readonly StoredCollectionItem[] {
  return header.manifest.members.map(member => {
    const raw = rows.items.find(value => isRecord(value) && value.id === collectionItemKey(header.fence.projectId, header.fence.collectionId, member.memberId));
    if (!isRecord(raw) || raw.storageVersion !== 1 || !isRecord(raw.data)) throw new Error('Corrupt collection item.');
    const item = raw.data;
    if (item.memberId !== member.memberId || item.index !== member.index || !integer(item.revision) || item.revision < 1 || typeof item.name !== 'string' || item.name.length > 240
      || !['unattempted', 'admitted', 'preparing', 'executing', 'reviewing', 'ready', 'needs-repair', 'unresolved', 'unsupported'].includes(String(item.executionState))
      || !['not-ready', 'awaiting-destination', 'write-intent', 'written', 'delivery-uncertain', 'handoff-requested'].includes(String(item.deliveryState))
      || typeof item.active !== 'boolean' || item.active !== ['admitted', 'preparing', 'executing', 'reviewing'].includes(String(item.executionState))
      || typeof item.sourceRequired !== 'boolean' || !integer(item.reservedBytes) || !integer(item.metadataHoldBytes) || !parseGeneralImageCollectionBudgets(item.budget)
      || !(item.reason === null || typeof item.reason === 'string' && item.reason.length <= 240) || !Array.isArray(item.attempts) || !Array.isArray(item.deliveryHistory)
      || !(item.admission === null || parseGeneralImageCollectionItemReceipt(item.admission)) || !(item.terminal === null || parseGeneralImageCollectionItemResultReceipt(item.terminal))
      || !(item.deliveryIntent === null || parseGeneralImageCollectionDeliveryIntent(item.deliveryIntent))) throw new Error('Corrupt collection item.');
    return item as unknown as StoredCollectionItem;
  });
}
export function readCollectionSpool(rows: ImageCollectionRows, header: StoredCollectionHeader, memberId: string): StoredCollectionSpool {
  const id = collectionSpoolKey(header.fence.projectId, header.fence.collectionId, memberId);
  const value = rows.spool.find(value => isRecord(value) && value.id === id);
  if (value === undefined) return { id, storageVersion: 1, sourcePng: null, resultPng: null, previewPng: null, overlayPng: null };
  if (!isRecord(value) || value.storageVersion !== 1 || ['sourcePng', 'resultPng', 'previewPng', 'overlayPng'].some(key => value[key] !== null && !(value[key] instanceof Blob))) throw new Error('Corrupt collection pixel spool.');
  return value as unknown as StoredCollectionSpool;
}
export function collectionItemSnapshot(header: StoredCollectionHeader, item: StoredCollectionItem): GeneralImageCollectionItemSnapshot {
  return { member: header.manifest.members[item.index]!, memberId: item.memberId, name: item.name, revision: item.revision, executionState: item.executionState,
    deliveryState: item.deliveryState, sourceRequired: item.sourceRequired, attemptId: item.attemptId, taskId: item.taskId, deadlineAt: item.deadlineAt,
    result: item.terminal?.result ?? null, ...(item.preparation ? { preparation: item.preparation } : {}), reason: item.reason, deliveryIntent: item.deliveryIntent };
}
