/**
 * Collection delivery persistence. Issued results authorize one intent, while
 * only an issued observation of its exact bytes allows delivery release. An
 * uncontinued canary retains its checked spool until verified Continue.
 * Reconciliation tokens inspect an existing intent without granting another
 * write; lifecycle and item revision checks apply inside every transaction.
 * See ADR 0094 for the separate browser-owned filesystem boundary.
 */
import { retainedCollectionReviewSpool } from './collectionReviewRetention';
import { isRecord } from '@/lib/guards';
import { collectionSourceKey, isOpaqueImageCollectionHandle } from '@/lib/library/imageCollectionSchema';
import { digestGeneralImageCollectionResultIdentity, isIssuedGeneralImageCollectionDeliveryObservation,
  parseGeneralImageCollectionDeliveryIntent } from './collectionProtocol';
import { collectionId, readCollectionSpool, sameCollectionFence, type StoredCollectionItem } from './collectionStoredRecords';
import { shouldRetainUncontinuedCanary } from './collectionCanaryRetention';
import type { CollectionResultIssuance, CollectionStoreInternals, CollectionStoreState } from './collectionStoreInternals';
import type { GeneralImageCollectionDeliveryIntent } from './collectionTypes';
import type { GeneralImageCollectionCheckedResult, GeneralImageCollectionDeliveryPermit, GeneralImageCollectionDestinationRecord,
  GeneralImageCollectionFence, GeneralImageCollectionStorePort, GeneralImageCollectionWriteIntent } from './collectionStoreTypes';

const DESTINATION_MEMBER = '$destination';
const INTENT_HOLD_BYTES = 4096;
type DeliveryMethods = Pick<GeneralImageCollectionStorePort, 'saveSourceHandle' | 'readSourceHandle' | 'saveDestination' | 'readDestination'
  | 'issueDeliveryPermit' | 'issueReviewedDeliveryRetryPermit' | 'beginWriteIntent' | 'isWriteIntentCurrent' | 'readWriteIntent'
  | 'verifyWritten' | 'markDeliveryUncertain' | 'recordHandoff'>;
interface PermitRecord { readonly result: GeneralImageCollectionCheckedResult; readonly previous: GeneralImageCollectionDeliveryIntent | null }
interface IntentRecord { readonly kind: 'write' | 'reconcile'; readonly token: GeneralImageCollectionWriteIntent; readonly resultIdentity: string }

const equalIntent = (a: GeneralImageCollectionDeliveryIntent, b: GeneralImageCollectionDeliveryIntent): boolean =>
  a.collectionId === b.collectionId && a.memberId === b.memberId && a.attemptId === b.attemptId && a.resultDigest === b.resultDigest
  && a.destinationId === b.destinationId && a.directoryName === b.directoryName && a.entryName === b.entryName
  && a.candidatePngDigest === b.candidatePngDigest && a.pngBytes === b.pngBytes && a.intentId === b.intentId;
const sameIdentity = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const safeDirectoryName = (name: string): boolean => name.length > 0 && name.length <= 180 && name !== '.' && name !== '..' && !/[\\/\u0000-\u001f]/.test(name);
const authorized = (check: () => boolean): void => { if (!check()) throw new Error('collection-delivery-stopped'); };
const requireItem = (state: CollectionStoreState, memberId: string, revision?: number): StoredCollectionItem => {
  const item = state.items.find(value => value.memberId === memberId);
  if (!item || revision !== undefined && item.revision !== revision) throw new Error('collection-delivery-item-stale');
  return item;
};
const replaceItem = (state: CollectionStoreState, item: StoredCollectionItem): readonly StoredCollectionItem[] =>
  state.items.map(value => value.memberId === item.memberId ? item : value);
const sourceKey = (fence: GeneralImageCollectionFence, memberId: string): string => collectionSourceKey(fence.projectId, fence.collectionId, memberId);
const releaseIntentHold = (item: StoredCollectionItem): number => item.deliveryState === 'write-intent'
  ? Math.max(0, item.metadataHoldBytes - INTENT_HOLD_BYTES) : item.metadataHoldBytes;

function destinationFrom(state: CollectionStoreState): GeneralImageCollectionDestinationRecord | null {
  const row = state.rows.sources.find(value => isRecord(value) && value.id === sourceKey(state.header.fence, DESTINATION_MEMBER));
  if (row === undefined) return null;
  if (!isRecord(row) || row.storageVersion !== 1 || !isRecord(row.data) || row.data.kind !== 'destination'
    || !collectionId(row.data.destinationId) || typeof row.data.directoryName !== 'string' || !safeDirectoryName(row.data.directoryName)
    || !Number.isSafeInteger(row.data.generation) || (row.data.generation as number) < 1 || (row.data.generation as number) > state.header.fence.generation
    || !isOpaqueImageCollectionHandle(row.handle) || row.handle.kind !== 'directory') throw new Error('collection-delivery-destination-corrupt');
  return Object.freeze({ destinationId: row.data.destinationId, directoryName: row.data.directoryName, handle: row.handle as FileSystemDirectoryHandle });
}

export function createCollectionDeliveryPersistence(ports: CollectionStoreInternals, issuance: CollectionResultIssuance): DeliveryMethods {
  const permits = new WeakMap<GeneralImageCollectionDeliveryPermit, PermitRecord>();
  const intents = new WeakMap<GeneralImageCollectionWriteIntent, IntentRecord>();

  function checkedResult(state: CollectionStoreState, result: GeneralImageCollectionCheckedResult): StoredCollectionItem {
    if (!issuance.isIssuedResult(result) || !sameCollectionFence(state.header.fence, result.fence)) throw new Error('collection-delivery-result-stale');
    const item = requireItem(state, result.memberId, result.revision);
    const spool = readCollectionSpool(state.rows, state.header, item.memberId);
    if (item.executionState !== 'ready' || !item.terminal?.result || !sameIdentity(item.terminal.result, result.identity)
      || !spool.resultPng || spool.resultPng.size !== result.png.size || result.png.size < 1) throw new Error('collection-delivery-result-stale');
    return item;
  }

  function issueIntent(fence: GeneralImageCollectionFence, item: StoredCollectionItem, kind: IntentRecord['kind']): GeneralImageCollectionWriteIntent {
    const intent = parseGeneralImageCollectionDeliveryIntent(item.deliveryIntent);
    if (!intent || !item.terminal?.result) throw new Error('collection-delivery-intent-missing');
    const token = Object.freeze({ fence: Object.freeze({ ...fence }), memberId: item.memberId, revision: item.revision, intent: Object.freeze(intent) });
    intents.set(token, { token, kind, resultIdentity: JSON.stringify(item.terminal.result) });
    return token;
  }

  function checkedIntent(state: CollectionStoreState, token: GeneralImageCollectionWriteIntent): StoredCollectionItem {
    const issued = intents.get(token);
    if (!issued || issued.token !== token || !sameCollectionFence(token.fence, state.header.fence)) throw new Error('collection-delivery-intent-stale');
    const item = requireItem(state, token.memberId, token.revision);
    if (!item.deliveryIntent || !equalIntent(item.deliveryIntent, token.intent)
      || JSON.stringify(item.terminal?.result) !== issued.resultIdentity
      || item.deliveryState !== 'write-intent' && item.deliveryState !== 'delivery-uncertain') throw new Error('collection-delivery-intent-stale');
    if (issued.kind === 'write') {
      const destination = destinationFrom(state);
      if (!destination || destination.destinationId !== token.intent.destinationId || destination.directoryName !== token.intent.directoryName) {
        throw new Error('collection-delivery-destination-stale');
      }
    }
    return item;
  }

  async function issuePermit(result: GeneralImageCollectionCheckedResult, previousId?: string): Promise<GeneralImageCollectionDeliveryPermit | null> {
    try {
      const state = await ports.load(result.fence);
      const item = checkedResult(state, result);
      const previous = previousId === undefined ? null : item.deliveryIntent;
      if (previousId === undefined ? item.deliveryState !== 'awaiting-destination' && item.deliveryState !== 'handoff-requested'
        : item.deliveryState !== 'delivery-uncertain' || !previous || previous.intentId !== previousId) return null;
      if (!await ports.isCurrent(result.fence, result.memberId, result.revision) || !issuance.isIssuedResult(result)) return null;
      const permit = Object.freeze({}) as GeneralImageCollectionDeliveryPermit;
      permits.set(permit, { result, previous: previous ? Object.freeze({ ...previous }) : null });
      return permit;
    } catch { return null; }
  }

  function consumePermit(permit: GeneralImageCollectionDeliveryPermit): PermitRecord {
    const issued = permits.get(permit);
    permits.delete(permit);
    if (!issued) throw new Error('collection-delivery-permit-refused');
    return issued;
  }

  return {
    async saveSourceHandle(input) {
      const fence = Object.freeze({ ...input.fence });
      const { handle, memberId, expectedRevision, stillAuthorized } = input;
      if (!isOpaqueImageCollectionHandle(handle) || handle.kind !== 'file') throw new Error('collection-source-handle-invalid');
      await ports.mutate(fence, state => {
        authorized(stillAuthorized);
        const item = requireItem(state, memberId, expectedRevision);
        if (state.header.manifest.members[item.index]?.kind !== 'image') throw new Error('collection-source-handle-invalid');
        const row = { id: sourceKey(state.header.fence, item.memberId), storageVersion: 1, handle,
          data: { kind: 'source', generation: state.header.fence.generation, memberId: item.memberId } };
        return { sources: [row], items: replaceItem(state, { ...item, revision: item.revision + 1 }), result: () => undefined };
      });
    },
    async readSourceHandle(value, memberId) {
      const fence = Object.freeze({ ...value });
      const state = await ports.load(fence);
      const item = requireItem(state, memberId);
      const row = state.rows.sources.find(value => isRecord(value) && value.id === sourceKey(state.header.fence, memberId));
      if (row === undefined) return null;
      if (!isRecord(row) || row.storageVersion !== 1 || !isRecord(row.data) || row.data.kind !== 'source' || row.data.memberId !== memberId
        || !Number.isSafeInteger(row.data.generation) || (row.data.generation as number) < 1 || (row.data.generation as number) > state.header.fence.generation
        || !isOpaqueImageCollectionHandle(row.handle) || row.handle.kind !== 'file') throw new Error('collection-source-handle-corrupt');
      if (!await ports.isCurrent(fence, memberId, item.revision)) throw new Error('collection-source-handle-stale');
      return row.handle as FileSystemFileHandle;
    },
    async saveDestination(value, destination) {
      const fence = Object.freeze({ ...value });
      const { destinationId, directoryName, handle } = destination;
      if (!collectionId(destinationId) || !safeDirectoryName(directoryName)
        || !isOpaqueImageCollectionHandle(handle) || handle.kind !== 'directory') throw new Error('collection-delivery-destination-invalid');
      await ports.mutate(fence, state => {
        const existing = destinationFrom(state);
        if (existing?.destinationId === destinationId || state.items.some(item => (item.deliveryState === 'write-intent'
          || item.deliveryState === 'delivery-uncertain') && item.deliveryIntent?.destinationId !== destinationId)) {
          throw new Error('collection-delivery-destination-in-use');
        }
        return { sources: [{ id: sourceKey(state.header.fence, DESTINATION_MEMBER), storageVersion: 1, handle,
          data: { kind: 'destination', generation: state.header.fence.generation, destinationId, directoryName } }], result: () => undefined };
      });
    },
    async readDestination(value) {
      const fence = Object.freeze({ ...value });
      const state = await ports.load(fence);
      const fresh = await ports.load(fence);
      if (fresh.header.revision !== state.header.revision || !sameCollectionFence(fresh.header.fence, state.header.fence)) {
        throw new Error('collection-delivery-destination-stale');
      }
      return destinationFrom(fresh);
    },
    issueDeliveryPermit: result => issuePermit(result),
    issueReviewedDeliveryRetryPermit: (result, expectedIntentId) => issuePermit(result, expectedIntentId),
    async beginWriteIntent(permit, value, stillAuthorized) {
      // Consuming before hashing also prevents two concurrent callers sharing a permit.
      const issued = consumePermit(permit);
      authorized(stillAuthorized);
      const parsed = parseGeneralImageCollectionDeliveryIntent(value);
      if (!parsed) throw new Error('collection-delivery-invalid-intent');
      const intent = Object.freeze(parsed);
      const resultDigest = await digestGeneralImageCollectionResultIdentity(issued.result.identity);
      return ports.mutate(issued.result.fence, state => {
        authorized(stillAuthorized);
        const item = checkedResult(state, issued.result);
        const destination = destinationFrom(state);
        const previous = issued.previous;
        if (previous ? item.deliveryState !== 'delivery-uncertain' || !item.deliveryIntent || !equalIntent(item.deliveryIntent, previous)
          : item.deliveryState !== 'awaiting-destination' && item.deliveryState !== 'handoff-requested') throw new Error('collection-delivery-permit-stale');
        if (!destination || destination.destinationId !== intent.destinationId || destination.directoryName !== intent.directoryName
          || intent.collectionId !== state.header.fence.collectionId || intent.memberId !== item.memberId
          || intent.attemptId !== issued.result.identity.attemptId || intent.resultDigest !== resultDigest
          || intent.candidatePngDigest !== issued.result.identity.candidatePngDigest || intent.pngBytes !== issued.result.png.size
          || [...item.deliveryHistory, ...(item.deliveryIntent ? [item.deliveryIntent] : [])].some(old => old.intentId === intent.intentId || old.entryName === intent.entryName)) {
          throw new Error('collection-delivery-invalid-intent');
        }
        const next: StoredCollectionItem = { ...item, revision: item.revision + 1, deliveryState: 'write-intent', deliveryIntent: intent,
          deliveryHistory: previous ? [...item.deliveryHistory, previous] : item.deliveryHistory,
          metadataHoldBytes: item.metadataHoldBytes + INTENT_HOLD_BYTES, reason: null };
        return { items: replaceItem(state, next), result: committed => issueIntent(committed.header.fence, requireItem(committed, item.memberId), 'write') };
      });
    },
    async isWriteIntentCurrent(token) {
      if (!intents.has(token)) return false;
      try {
        checkedIntent(await ports.load(token.fence), token);
        return await ports.isCurrent(token.fence, token.memberId, token.revision);
      } catch { return false; }
    },
    async readWriteIntent(value, memberId) {
      const fence = Object.freeze({ ...value });
      const state = await ports.load(fence);
      const item = requireItem(state, memberId);
      const revision = item.revision;
      if ((item.deliveryState !== 'write-intent' && item.deliveryState !== 'delivery-uncertain') || !item.deliveryIntent || !item.terminal?.result) return null;
      const identity = item.terminal.result;
      const intent = item.deliveryIntent;
      const spool = readCollectionSpool(state.rows, state.header, memberId);
      if (intent.collectionId !== fence.collectionId || intent.memberId !== memberId || intent.attemptId !== identity.attemptId
        || !spool.resultPng || spool.resultPng.size !== intent.pngBytes
        || intent.candidatePngDigest !== identity.candidatePngDigest || intent.resultDigest !== await digestGeneralImageCollectionResultIdentity(identity)
        || !await ports.isCurrent(fence, memberId, revision)) return null;
      return issueIntent(state.header.fence, item, 'reconcile');
    },
    async verifyWritten(token, observation, stillAuthorized) {
      if (!isIssuedGeneralImageCollectionDeliveryObservation(observation) || !equalIntent(observation.intent, token.intent)
        || observation.observedPngDigest !== token.intent.candidatePngDigest || observation.observedBytes !== token.intent.pngBytes) {
        throw new Error('collection-delivery-observation-invalid');
      }
      await ports.mutate(token.fence, state => {
        authorized(stillAuthorized);
        if (!isIssuedGeneralImageCollectionDeliveryObservation(observation)) throw new Error('collection-delivery-observation-invalid');
        const item = checkedIntent(state, token);
        const spool = readCollectionSpool(state.rows, state.header, item.memberId);
        const retain = shouldRetainUncontinuedCanary(state, item);
        const review = retain ? null : retainedCollectionReviewSpool(state.header, item, spool);
        return { items: replaceItem(state, { ...item, revision: item.revision + 1, deliveryState: 'written', reservedBytes: 0,
          metadataHoldBytes: releaseIntentHold(item), ...(retain ? {} : { sourcePngDigest: null, previewPngDigest: review ? item.previewPngDigest : null, overlayPngDigest: null }), reason: null }),
        ...(retain ? {} : review ? { spool: [review] } : { deleteSpool: [spool.id] }), result: () => { intents.delete(token); } };
      });
    },
    async markDeliveryUncertain(token, reason) {
      if (typeof reason !== 'string' || reason.trim().length === 0) throw new Error('collection-delivery-reason-invalid');
      const boundedReason = reason.slice(0, 240);
      if (boundedReason.trim().length === 0) throw new Error('collection-delivery-reason-invalid');
      await ports.mutate(token.fence, state => {
        const item = checkedIntent(state, token);
        return { items: replaceItem(state, { ...item, revision: item.revision + 1, deliveryState: 'delivery-uncertain',
          metadataHoldBytes: releaseIntentHold(item), reason: boundedReason }), result: () => { intents.delete(token); } };
      });
    },
    async recordHandoff(permit, stillAuthorized) {
      const issued = consumePermit(permit);
      if (issued.previous) throw new Error('collection-delivery-permit-refused');
      await ports.mutate(issued.result.fence, state => {
        authorized(stillAuthorized);
        const item = checkedResult(state, issued.result);
        if (item.deliveryState !== 'awaiting-destination' && item.deliveryState !== 'handoff-requested') throw new Error('collection-delivery-permit-stale');
        return { items: replaceItem(state, { ...item, revision: item.revision + 1, deliveryState: 'handoff-requested' }), result: () => undefined };
      });
    },
  };
}
