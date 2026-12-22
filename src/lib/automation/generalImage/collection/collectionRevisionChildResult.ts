/** Exact ready child results are read from stored rows; written receipts require fresh file verification. */
import { runImageCollectionTransaction } from '@/lib/library/imageCollectionAccess';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { collectionForgetKey, IMAGE_COLLECTION_ERASE_ID } from '@/lib/library/imageCollectionSchema';
import { COLLECTION_JSON_BUDGET } from './collectionGuards';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionResultIdentity, parseGeneralImageCollectionResultIdentity,
  verifyGeneralImageCollectionManifest, verifyGeneralImageCollectionResultIdentity } from './collectionProtocol';
import { checkCollectionRevisionPng } from './collectionRevisionSource';
import { collectionEpoch, readCollectionSpool, readStoredCollectionHeader, readStoredCollectionItems, sameCollectionFence } from './collectionStoredRecords';
import type { GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from './collectionStoreTypes';
import type { GeneralImageCollectionResultIdentity } from './collectionTypes';

export interface CollectionRevisionChildResultInput {
  readonly snapshot: GeneralImageCollectionSnapshot;
  readonly memberId: string;
  readonly expectedRevision: number;
  readonly expectedResult: GeneralImageCollectionResultIdentity;
  readonly store: Pick<GeneralImageCollectionStorePort, 'readDestination'>;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
}
export interface CollectionRevisionChildResultLease {
  readonly png: Blob;
  readonly identity: GeneralImageCollectionResultIdentity;
  readonly deliveryIntentId: string | null;
  validateCurrent(): Promise<boolean>;
  release(): void;
}
const active = new WeakMap<object, Map<string, object>>();
const signature = (value: unknown): string => canonicalStableJson(value, COLLECTION_JSON_BUDGET);
const safeName = (name: string): boolean => !!name && name.length <= 240 && name !== '.' && name !== '..' && !/[\\/\u0000-\u001f]/.test(name);

/** Selected metadata is a comparison target only; actual result, grid and delivery bindings come from checked stored rows. */
export async function acquireCollectionRevisionChildResult(input: CollectionRevisionChildResultInput): Promise<CollectionRevisionChildResultLease | null> {
  const { signal, store } = input;
  let held: Blob | null = null, transferred = false, releaseSlot: (() => void) | null = null;
  const live = () => { try { return !signal.aborted && input.isCurrent(); } catch { return false; } };
  const release = () => { held = null; signal.removeEventListener('abort', release); releaseSlot?.(); };
  try {
    if (!live() || input.snapshot.counts.active !== 0) return null;
    const fence = { ...input.snapshot.fence }, manifestDigest = input.snapshot.manifestDigest, snapshotRevision = input.snapshot.revision;
    const { memberId, expectedRevision } = input;
    const expectedResult = parseGeneralImageCollectionResultIdentity(input.expectedResult);
    if (!expectedResult) return null;
    const expectedSignature = signature(expectedResult), slots = active.get(store) ?? new Map<string, object>(), reservation = {};
    active.set(store, slots);
    if (slots.has(fence.projectId)) return null;
    slots.set(fence.projectId, reservation);
    releaseSlot = () => { if (slots.get(fence.projectId) === reservation) slots.delete(fence.projectId); };
    signal.addEventListener('abort', release, { once: true });
    const read = (initial = false) => runImageCollectionTransaction(fence.projectId, 'readonly', view => {
      const header = readStoredCollectionHeader(view.rows, fence.projectId, fence.collectionId);
      if (!live() || !header || view.incarnation !== fence.projectIncarnation || !sameCollectionFence(header.fence, fence)
        || header.manifestDigest !== manifestDigest || initial && header.revision !== snapshotRevision
        || collectionEpoch(view.rows.headers, collectionForgetKey(fence.projectId)) !== fence.forgetEpoch
        || collectionEpoch(view.rows.headers, IMAGE_COLLECTION_ERASE_ID) !== fence.eraseEpoch) return null;
      const items = readStoredCollectionItems(view.rows, header), item = items.find(row => row.memberId === memberId);
      const member = item ? header.manifest.members[item.index] : null;
      if (items.some(row => row.active) || !item || !member || member.kind !== 'image' || item.revision !== expectedRevision
        || item.executionState !== 'ready' || !item.terminal?.result || signature(item.terminal.result) !== expectedSignature) return null;
      return { header, item, member, png: initial ? readCollectionSpool(view.rows, header, memberId).resultPng : null };
    });
    const captured = await read(true);
    if (!captured || !live()) return null;
    const itemSignature = signature(captured.item), result = captured.item.terminal!.result!;
    if (result.collectionId !== fence.collectionId || result.memberId !== memberId || result.attemptId !== captured.item.attemptId) return null;
    const validateCurrent = async (): Promise<boolean> => {
      try { if (!live()) return false; const fresh = await read(); return live() && !!fresh && signature(fresh.item) === itemSignature; }
      catch { return false; }
    };
    if (!await verifyGeneralImageCollectionManifest(captured.header.manifest) || !await validateCurrent()) return null;
    if (await digestGeneralImageCollectionManifest(captured.header.manifest) !== manifestDigest || !await validateCurrent()) return null;
    if (!await verifyGeneralImageCollectionResultIdentity(result, captured.header.manifest, captured.header.parentReceipt ?? undefined) || !await validateCurrent()) return null;
    const resultDigest = await digestGeneralImageCollectionResultIdentity(result);
    if (!await validateCurrent()) return null;
    const intent = captured.item.deliveryIntent;
    const written = captured.item.deliveryState === 'written' && intent && intent.collectionId === fence.collectionId
      && intent.memberId === memberId && intent.attemptId === captured.item.attemptId && intent.resultDigest === resultDigest
      && intent.candidatePngDigest === result.candidatePngDigest ? intent : null;
    let png = captured.png;
    if (!png && written && safeName(written.entryName)) {
      const destination = await store.readDestination(fence);
      if (!await validateCurrent()) return null;
      if (destination?.destinationId === written.destinationId && destination.directoryName === written.directoryName) {
        const handle = await destination.handle.getFileHandle(written.entryName);
        if (!await validateCurrent()) return null;
        png = await handle.getFile();
        if (!await validateCurrent()) return null;
      }
    }
    if (!png) return null;
    const pngBytes = captured.png?.size ?? written?.pngBytes;
    if (pngBytes === undefined || png.size !== pngBytes) return null;
    held = await checkCollectionRevisionPng(png, { artifactId: `artifact_${resultDigest}`, pngDigest: result.candidatePngDigest,
      pixelDigest: result.candidatePixelDigest, pngBytes, width: captured.member.source.width, height: captured.member.source.height }, validateCurrent);
    png = null;
    if (!held || !await validateCurrent()) return null;
    transferred = true;
    return Object.freeze({ get png() { if (!held) throw new Error('Child result bytes released.'); return held; },
      identity: Object.freeze(result), deliveryIntentId: written && written.pngBytes === pngBytes ? written.intentId : null,
      validateCurrent, release });
  } catch { return null; }
  finally { if (!transferred) release(); }
}
