/** Capacity-backed ordinary replacement PNGs; immutable metadata does not imply byte availability. */
import { isRecord } from '@/lib/guards';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeRgba8Png, isRgba8Png } from '@/lib/image/pngDecoder';
import { runImageCollectionTransaction } from '@/lib/library/libraryDb';
import type { ImageCollectionTransaction } from '@/lib/library/imageCollectionTransactions';
import { collectionSourceKey, collectionSpoolKey, collectionForgetKey, IMAGE_COLLECTION_ERASE_ID, IMAGE_COLLECTION_EDITION_PIXEL_TAG,
  imageCollectionUsage, imageCollectionEditionPixelWindow, IMAGE_COLLECTION_METADATA_LIMIT_BYTES, type ImageCollectionRows } from '@/lib/library/imageCollectionSchema';
import { sharedImageQuotaUsage, GENERAL_IMAGE_COHORT_QUOTA_BYTES, GENERAL_IMAGE_COHORT_QUOTA_ID } from '@/lib/library/imageCohortSchema';
import { collectionEpoch, collectionRowsFor, headerEnvelope, readStoredCollectionHeader, readStoredCollectionItems, sameCollectionFence } from './collectionStoredRecords';
import { isCollectionReviewPreviewThumbnailOnly } from './collectionReviewPreview';
import { collectionCount, collectionId } from './collectionGuards';
import { collectionEditionAccessFence, createCollectionEditionStore, requireCurrentCollectionEdition } from './collectionEditionPersistence';
import { parseCollectionArtifactIdentity, sameCollectionArtifactIdentity } from './collectionEditionProtocol';
import type { CollectionArtifactIdentity, CollectionEdition, CollectionEditionWrite } from './collectionEditionTypes';
import { selectionMetadataHold } from './collectionSampleStorage';
import type { GeneralImageCollectionFence } from './collectionStoreTypes';

declare const reservationBrand: unique symbol;
export interface CollectionEditionPixelReservation { readonly reservationId: string; readonly [reservationBrand]: true }
interface Reservation { readonly edition: CollectionEdition; readonly fence: GeneralImageCollectionFence; readonly width: number; readonly height: number; readonly bytes: number }
interface PixelRecord { readonly id: string; readonly storageVersion: 1; readonly handle: null; readonly data: {
  readonly tag: typeof IMAGE_COLLECTION_EDITION_PIXEL_TAG; readonly reservationId: string; readonly width: number; readonly height: number;
  readonly reservedBytes: number; readonly artifact: CollectionArtifactIdentity | null;
} }
const reservations = new WeakMap<CollectionEditionPixelReservation, Reservation>();
const activeReservations = new Map<string, WeakRef<CollectionEditionPixelReservation>>();
const member = (id: string) => `$edition-pixels:${id}`;
const metaKey = (f: GeneralImageCollectionFence, id: string) => collectionSourceKey(f.projectId, f.collectionId, member(id));
const spoolKey = (f: GeneralImageCollectionFence, id: string) => collectionSpoolKey(f.projectId, f.collectionId, member(id));
const check = (fn: () => boolean) => { if (typeof fn !== 'function' || !fn()) throw new Error('Edition pixel action stopped.'); };
function current(view: ImageCollectionTransaction, f: GeneralImageCollectionFence): void {
  if (view.incarnation !== f.projectIncarnation || collectionEpoch(view.rows.headers, collectionForgetKey(f.projectId)) !== f.forgetEpoch
    || collectionEpoch(view.rows.headers, IMAGE_COLLECTION_ERASE_ID) !== f.eraseEpoch
    || !sameCollectionFence(readStoredCollectionHeader(view.rows, f.projectId, f.collectionId)?.fence ?? f, f)
    || !readStoredCollectionHeader(view.rows, f.projectId, f.collectionId)) throw new Error('Stale edition pixel lifecycle.');
}
function records(view: ImageCollectionTransaction, f: GeneralImageCollectionFence): PixelRecord[] {
  for (const [id, token] of activeReservations) if (!token.deref() || !view.rows.sources.some(row => isRecord(row) && row.id === id)) activeReservations.delete(id);
  return view.rows.sources.filter(row => isRecord(row) && isRecord(row.data) && row.data.tag === IMAGE_COLLECTION_EDITION_PIXEL_TAG
    && typeof row.id === 'string' && row.id.startsWith(JSON.stringify(['image-collection-source', f.projectId, f.collectionId]).slice(0, -1) + ',')).map(row => {
    const r = readExactDataRecord(row, { required: ['id', 'storageVersion', 'handle', 'data'] });
    const d = r ? readExactDataRecord(r.data, { required: ['tag', 'reservationId', 'width', 'height', 'reservedBytes', 'artifact'] }) : null;
    const artifact = d?.artifact === null ? null : parseCollectionArtifactIdentity(d?.artifact);
    if (!r || !d || r.storageVersion !== 1 || r.handle !== null || !collectionId(d.reservationId) || r.id !== metaKey(f, d.reservationId)
      || !collectionCount(d.width) || !collectionCount(d.height) || !d.width || !d.height || d.width * d.height > 2_000_000
      || !collectionCount(d.reservedBytes, 32 * 1024 * 1024) || d.artifact !== null && (!artifact || d.reservedBytes !== 0)) throw new Error('Corrupt edition pixel reservation.');
    return { id: r.id as string, storageVersion: 1, handle: null, data: { tag: IMAGE_COLLECTION_EDITION_PIXEL_TAG, reservationId: d.reservationId,
      width: d.width, height: d.height, reservedBytes: d.reservedBytes, artifact } };
  });
}
function apply(view: ImageCollectionTransaction, row: PixelRecord | null, png: Blob | null, f: GeneralImageCollectionFence, reservationId: string): void {
  const sourceId = metaKey(f, reservationId), pixelId = spoolKey(f, reservationId);
  const spool = { id: pixelId, storageVersion: 1, sourcePng: null, resultPng: png, previewPng: null, overlayPng: null };
  let rows: ImageCollectionRows = { ...view.rows, sources: [...view.rows.sources.filter(v => !isRecord(v) || v.id !== sourceId), ...(row ? [row] : [])],
    spool: [...view.rows.spool.filter(v => !isRecord(v) || v.id !== pixelId), ...(png ? [spool] : [])] };
  const header = readStoredCollectionHeader(view.rows, f.projectId, f.collectionId)!;
  let adjusted: ReturnType<typeof headerEnvelope> | null = null;
  if (header.parentReceipt && !header.stopped) {
    const unreserved = headerEnvelope({ ...header, revision: header.revision + 1, metadataReservedBytes: 0 });
    const headers = rows.headers.map(value => isRecord(value) && value.id === unreserved.id ? unreserved : value);
    const actual = imageCollectionUsage(collectionRowsFor({ ...rows, headers }, f.projectId, f.collectionId)).metadataBytes;
    const logicalHold = readStoredCollectionItems(view.rows, header).reduce((sum, item) => sum + item.metadataHoldBytes, selectionMetadataHold(header.selection));
    if (actual + logicalHold > IMAGE_COLLECTION_METADATA_LIMIT_BYTES) throw new Error('Collection metadata capacity exceeded.');
    adjusted = headerEnvelope({ ...header, revision: header.revision + 1, metadataReservedBytes: IMAGE_COLLECTION_METADATA_LIMIT_BYTES - actual });
    const changedHeader = adjusted;
    rows = { ...rows, headers: headers.map(value => isRecord(value) && value.id === changedHeader.id ? changedHeader : value) };
  }
  imageCollectionUsage(rows); const usage = sharedImageQuotaUsage(view.cohorts, rows);
  if (usage.committedBytes + usage.reservedBytes > GENERAL_IMAGE_COHORT_QUOTA_BYTES) throw new Error('Edition pixel capacity exceeded.');
  if (adjusted) view.stores.headers.put(adjusted);
  if (row) view.stores.sources.put(row); else view.stores.sources.delete(sourceId);
  if (png) view.stores.spool.put(spool); else view.stores.spool.delete(pixelId);
  view.cohortStore.put({ id: GENERAL_IMAGE_COHORT_QUOTA_ID, ...usage });
}
async function verifyPng(png: Blob, identity: CollectionArtifactIdentity): Promise<void> {
  if (png.size !== identity.pngBytes || png.size > 32 * 1024 * 1024) throw new Error('Edition PNG size mismatch.');
  const bytes = new Uint8Array(await png.arrayBuffer()); let rgba: Uint8Array | null = null;
  try {
    if (!isRgba8Png(bytes) || new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(16) !== identity.width
      || new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(20) !== identity.height) throw new Error('Edition PNG grid mismatch.');
    if (await sha256Bytes(bytes) !== identity.pngDigest) throw new Error('Edition PNG digest mismatch.');
    const pixels = await decodeRgba8Png(bytes); rgba = pixels.data;
    if (pixels.width !== identity.width || pixels.height !== identity.height || await sha256Bytes(pixels.data) !== identity.pixelDigest) throw new Error('Edition pixels mismatch.');
  } finally { bytes.fill(0); rgba?.fill(0); }
}
export async function reserveCollectionEditionPixels(edition: CollectionEdition, input: Readonly<{ reservationId: string; width: number; height: number; maxBytes: number }>, stillAuthorized: () => boolean): Promise<CollectionEditionPixelReservation> {
  const f = collectionEditionAccessFence(edition), spec = { ...input };
  check(stillAuthorized);
  if (!f || !collectionId(spec.reservationId) || !collectionCount(spec.width) || !collectionCount(spec.height) || !spec.width || !spec.height || spec.width * spec.height > 2_000_000
    || !collectionCount(spec.maxBytes, 32 * 1024 * 1024) || spec.maxBytes < 1 || !await createCollectionEditionStore().isCurrent(edition)) throw new Error('Invalid edition pixel reservation.');
  await runImageCollectionTransaction(f.projectId, 'readwrite', view => {
    current(view, f); requireCurrentCollectionEdition(view, edition); check(stillAuthorized); const rows = records(view, f);
    const header = readStoredCollectionHeader(view.rows, f.projectId, f.collectionId)!;
    const editionWindow = imageCollectionEditionPixelWindow(view.rows, f.projectId, f.collectionId);
    let count = editionWindow.items + 1, pixels = editionWindow.pixels + spec.width * spec.height;
    for (const item of readStoredCollectionItems(view.rows, header)) {
      const spool = view.rows.spool.find(row => isRecord(row) && row.id === collectionSpoolKey(f.projectId, f.collectionId, item.memberId));
      const hasPixels = isRecord(spool) && ['sourcePng', 'resultPng', 'previewPng', 'overlayPng'].some(field => spool[field] instanceof Blob)
        && !isCollectionReviewPreviewThumbnailOnly(header, item, spool);
      if (item.reservedBytes > 0 || hasPixels) { count++; const member = header.manifest.members[item.index]!; if (member.kind === 'image') pixels += member.source.width * member.source.height; }
    }
    if (rows.some(r => r.data.reservationId === spec.reservationId) || count > 12 || pixels > 12_000_000) throw new Error('Edition pixel window full.');
    apply(view, { id: metaKey(f, spec.reservationId), storageVersion: 1, handle: null, data: { tag: IMAGE_COLLECTION_EDITION_PIXEL_TAG,
      reservationId: spec.reservationId, width: spec.width, height: spec.height, reservedBytes: spec.maxBytes, artifact: null } }, null, f, spec.reservationId);
  });
  const token = Object.freeze({ reservationId: spec.reservationId }) as CollectionEditionPixelReservation;
  activeReservations.set(metaKey(f, spec.reservationId), new WeakRef(token));
  reservations.set(token, { edition, fence: f, width: spec.width, height: spec.height, bytes: spec.maxBytes }); return token;
}
export async function retainCollectionEditionPixels(token: CollectionEditionPixelReservation, value: CollectionArtifactIdentity, png: Blob, stillAuthorized: () => boolean): Promise<void> {
  const bound = reservations.get(token), artifact = parseCollectionArtifactIdentity(value);
  if (!bound || !artifact || !(png instanceof Blob) || artifact.width !== bound.width || artifact.height !== bound.height || artifact.pngBytes > bound.bytes) throw new Error('Edition pixel reservation unavailable.');
  check(stillAuthorized); await verifyPng(png, artifact); check(stillAuthorized);
  await runImageCollectionTransaction(bound.fence.projectId, 'readwrite', view => {
    current(view, bound.fence); requireCurrentCollectionEdition(view, bound.edition); check(stillAuthorized); const rows = records(view, bound.fence), row = rows.find(r => r.data.reservationId === token.reservationId);
    if (!row || row.data.artifact !== null || row.data.reservedBytes !== bound.bytes || rows.some(r => r.data.artifact?.artifactId === artifact.artifactId)) throw new Error('Edition pixel reservation stale.');
    apply(view, { ...row, data: { ...row.data, reservedBytes: 0, artifact } }, png, bound.fence, token.reservationId);
  });
  reservations.delete(token); activeReservations.delete(metaKey(bound.fence, token.reservationId));
}
export async function cancelCollectionEditionPixelReservation(token: CollectionEditionPixelReservation, stillAuthorized: () => boolean): Promise<void> {
  const bound = reservations.get(token); if (!bound) return; check(stillAuthorized);
  await runImageCollectionTransaction(bound.fence.projectId, 'readwrite', view => {
    current(view, bound.fence); check(stillAuthorized); const row = records(view, bound.fence).find(r => r.data.reservationId === token.reservationId);
    if (!row || row.data.artifact !== null) throw new Error('Edition reservation cannot be cancelled.');
    apply(view, null, null, bound.fence, token.reservationId);
  }); reservations.delete(token); activeReservations.delete(metaKey(bound.fence, token.reservationId));
}
export async function readCollectionEditionPixels(edition: CollectionEdition, value: CollectionArtifactIdentity): Promise<Blob | null> {
  const f = collectionEditionAccessFence(edition), artifact = parseCollectionArtifactIdentity(value);
  if (!f || !artifact || !await createCollectionEditionStore().isCurrent(edition)) return null;
  const result = await runImageCollectionTransaction(f.projectId, 'readonly', view => {
    current(view, f); requireCurrentCollectionEdition(view, edition); const row = records(view, f).find(r => r.data.artifact && sameCollectionArtifactIdentity(r.data.artifact, artifact));
    if (!row) return null; const spool = view.rows.spool.find(v => isRecord(v) && v.id === spoolKey(f, row.data.reservationId));
    if (!isRecord(spool) || !(spool.resultPng instanceof Blob)) throw new Error('Edition retained PNG missing.');
    return spool.resultPng;
  });
  if (!result) return null; await verifyPng(result, artifact);
  if (!await createCollectionEditionStore().isCurrent(edition)) throw new Error('Edition changed during PNG read.');
  return result;
}
export async function releaseWrittenCollectionEditionPixels(edition: CollectionEdition, write: CollectionEditionWrite, stillAuthorized: () => boolean): Promise<void> {
  if (write.kind !== 'artifact' || write.state !== 'written') throw new Error('Verified artifact write required.');
  const f = collectionEditionAccessFence(edition); if (!f) throw new Error('Fresh edition access required.');
  check(stillAuthorized);
  const store = createCollectionEditionStore();
  const frozenWrites = edition.state === 'frozen' ? await store.readWrites(edition) : [];
  const written = [...frozenWrites, ...await store.readArtifactWrites(edition, write.memberId)].find(w => w.intentId === write.intentId);
  if (!written || JSON.stringify(written) !== JSON.stringify(write)) throw new Error('Written edition observation missing.');
  await runImageCollectionTransaction(f.projectId, 'readwrite', view => {
    current(view, f); requireCurrentCollectionEdition(view, edition); check(stillAuthorized); const row = records(view, f).find(r => r.data.artifact && sameCollectionArtifactIdentity(r.data.artifact, write.artifact));
    if (row) apply(view, null, null, f, row.data.reservationId);
  });
}

export interface CollectionEditionPixelRecovery {
  readonly reservationId: string; readonly width: number; readonly height: number; readonly reservedBytes: number;
  readonly artifact: CollectionArtifactIdentity | null; readonly referenced: boolean; readonly recoverable: boolean;
}
/** Recovery inventories retained bytes without recreating a checked task or publication witness. */
export async function listCollectionEditionPixelRecovery(edition: CollectionEdition): Promise<readonly CollectionEditionPixelRecovery[]> {
  const fence = collectionEditionAccessFence(edition); if (!fence) throw new Error('Fresh edition access required.');
  if (!await createCollectionEditionStore().isCurrent(edition)) throw new Error('Stale edition recovery.');
  return runImageCollectionTransaction(fence.projectId, 'readonly', view => {
    current(view, fence); requireCurrentCollectionEdition(view, edition);
    return Object.freeze(records(view, fence).map(row => {
      const artifact = row.data.artifact;
      const referenced = !!artifact && collectionRowsFor(view.rows, fence.projectId, fence.collectionId).sources.some(source => {
        if (!isRecord(source) || !isRecord(source.data) || source.data.kind !== 'artifact-identity' || !isRecord(source.data.value)) return false;
        const identity = parseCollectionArtifactIdentity(source.data.value.identity); return !!identity && sameCollectionArtifactIdentity(identity, artifact);
      });
      return Object.freeze({ reservationId: row.data.reservationId, width: row.data.width, height: row.data.height, reservedBytes: row.data.reservedBytes,
        artifact: artifact ? Object.freeze({ ...artifact }) : null, referenced, recoverable: !artifact && !activeReservations.get(metaKey(fence, row.data.reservationId))?.deref() });
    }));
  });
}
/** Only an unused durable reservation can regain a cancellation/retention token after reload. */
export async function recoverCollectionEditionPixelReservation(edition: CollectionEdition, reservationId: string, stillAuthorized: () => boolean): Promise<CollectionEditionPixelReservation> {
  const fence = collectionEditionAccessFence(edition); if (!fence || !collectionId(reservationId)) throw new Error('Invalid edition recovery.');
  check(stillAuthorized);
  const token = Object.freeze({ reservationId }) as CollectionEditionPixelReservation;
  const bound = await runImageCollectionTransaction(fence.projectId, 'readonly', view => {
    current(view, fence); requireCurrentCollectionEdition(view, edition); check(stillAuthorized);
    const row = records(view, fence).find(row => row.data.reservationId === reservationId);
    if (!row || row.data.artifact || activeReservations.get(metaKey(fence, reservationId))?.deref()) throw new Error('Edition reservation is not recoverable.');
    activeReservations.set(metaKey(fence, reservationId), new WeakRef(token));
    return { edition, fence, width: row.data.width, height: row.data.height, bytes: row.data.reservedBytes };
  });
  reservations.set(token, bound); return token;
}
