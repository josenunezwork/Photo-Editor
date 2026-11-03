/** Capacity-backed ordinary replacement PNGs; immutable metadata does not imply byte availability. */
import { isRecord } from '@/lib/guards';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeRgba8Png, isRgba8Png } from '@/lib/image/pngDecoder';
import { runImageCollectionTransaction } from '@/lib/library/libraryDb';
import type { ImageCollectionTransaction } from '@/lib/library/imageCollectionTransactions';
import { collectionSourceKey, collectionSpoolKey, collectionForgetKey, IMAGE_COLLECTION_ERASE_ID, IMAGE_COLLECTION_EDITION_PIXEL_TAG,
  imageCollectionUsage, type ImageCollectionRows } from '@/lib/library/imageCollectionSchema';
import { sharedImageQuotaUsage, GENERAL_IMAGE_COHORT_QUOTA_BYTES, GENERAL_IMAGE_COHORT_QUOTA_ID } from '@/lib/library/imageCohortSchema';
import { collectionEpoch, readStoredCollectionHeader, sameCollectionFence } from './collectionStoredRecords';
import { collectionCount, collectionId } from './collectionGuards';
import { collectionEditionAccessFence, createCollectionEditionStore } from './collectionEditionPersistence';
import { parseCollectionArtifactIdentity, sameCollectionArtifactIdentity } from './collectionEditionProtocol';
import type { CollectionArtifactIdentity, CollectionEdition, CollectionEditionWrite } from './collectionEditionTypes';
import type { GeneralImageCollectionFence } from './collectionStoreTypes';

declare const reservationBrand: unique symbol;
export interface CollectionEditionPixelReservation { readonly reservationId: string; readonly [reservationBrand]: true }
interface Reservation { readonly edition: CollectionEdition; readonly fence: GeneralImageCollectionFence; readonly width: number; readonly height: number; readonly bytes: number }
interface PixelRecord { readonly id: string; readonly storageVersion: 1; readonly handle: null; readonly data: {
  readonly tag: typeof IMAGE_COLLECTION_EDITION_PIXEL_TAG; readonly reservationId: string; readonly width: number; readonly height: number;
  readonly reservedBytes: number; readonly artifact: CollectionArtifactIdentity | null;
} }
const reservations = new WeakMap<CollectionEditionPixelReservation, Reservation>();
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
  const rows: ImageCollectionRows = { ...view.rows, sources: [...view.rows.sources.filter(v => !isRecord(v) || v.id !== sourceId), ...(row ? [row] : [])],
    spool: [...view.rows.spool.filter(v => !isRecord(v) || v.id !== pixelId), ...(png ? [spool] : [])] };
  imageCollectionUsage(rows); const usage = sharedImageQuotaUsage(view.cohorts, rows);
  if (usage.committedBytes + usage.reservedBytes > GENERAL_IMAGE_COHORT_QUOTA_BYTES) throw new Error('Edition pixel capacity exceeded.');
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
    current(view, f); check(stillAuthorized); const rows = records(view, f);
    if (rows.some(r => r.data.reservationId === spec.reservationId) || rows.length >= 12 || rows.reduce((n, r) => n + r.data.width * r.data.height, spec.width * spec.height) > 12_000_000) throw new Error('Edition pixel window full.');
    apply(view, { id: metaKey(f, spec.reservationId), storageVersion: 1, handle: null, data: { tag: IMAGE_COLLECTION_EDITION_PIXEL_TAG,
      reservationId: spec.reservationId, width: spec.width, height: spec.height, reservedBytes: spec.maxBytes, artifact: null } }, null, f, spec.reservationId);
  });
  const token = Object.freeze({ reservationId: spec.reservationId }) as CollectionEditionPixelReservation;
  reservations.set(token, { edition, fence: f, width: spec.width, height: spec.height, bytes: spec.maxBytes }); return token;
}
export async function retainCollectionEditionPixels(token: CollectionEditionPixelReservation, value: CollectionArtifactIdentity, png: Blob, stillAuthorized: () => boolean): Promise<void> {
  const bound = reservations.get(token), artifact = parseCollectionArtifactIdentity(value);
  if (!bound || !artifact || !(png instanceof Blob) || artifact.width !== bound.width || artifact.height !== bound.height || artifact.pngBytes > bound.bytes) throw new Error('Edition pixel reservation unavailable.');
  check(stillAuthorized); await verifyPng(png, artifact); check(stillAuthorized);
  await runImageCollectionTransaction(bound.fence.projectId, 'readwrite', view => {
    current(view, bound.fence); check(stillAuthorized); const rows = records(view, bound.fence), row = rows.find(r => r.data.reservationId === token.reservationId);
    if (!row || row.data.artifact !== null || row.data.reservedBytes !== bound.bytes || rows.some(r => r.data.artifact?.artifactId === artifact.artifactId)) throw new Error('Edition pixel reservation stale.');
    apply(view, { ...row, data: { ...row.data, reservedBytes: 0, artifact } }, png, bound.fence, token.reservationId);
  });
  reservations.delete(token);
}
export async function cancelCollectionEditionPixelReservation(token: CollectionEditionPixelReservation, stillAuthorized: () => boolean): Promise<void> {
  const bound = reservations.get(token); if (!bound) return; check(stillAuthorized);
  await runImageCollectionTransaction(bound.fence.projectId, 'readwrite', view => {
    current(view, bound.fence); check(stillAuthorized); const row = records(view, bound.fence).find(r => r.data.reservationId === token.reservationId);
    if (!row || row.data.artifact !== null) throw new Error('Edition reservation cannot be cancelled.');
    apply(view, null, null, bound.fence, token.reservationId);
  }); reservations.delete(token);
}
export async function readCollectionEditionPixels(edition: CollectionEdition, value: CollectionArtifactIdentity): Promise<Blob | null> {
  const f = collectionEditionAccessFence(edition), artifact = parseCollectionArtifactIdentity(value);
  if (!f || !artifact || !await createCollectionEditionStore().isCurrent(edition)) return null;
  const result = await runImageCollectionTransaction(f.projectId, 'readonly', view => {
    current(view, f); const row = records(view, f).find(r => r.data.artifact && sameCollectionArtifactIdentity(r.data.artifact, artifact));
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
  const written = (await createCollectionEditionStore().readWrites(edition)).find(w => w.intentId === write.intentId);
  if (!written || JSON.stringify(written) !== JSON.stringify(write)) throw new Error('Written edition observation missing.');
  await runImageCollectionTransaction(f.projectId, 'readwrite', view => {
    current(view, f); check(stillAuthorized); const row = records(view, f).find(r => r.data.artifact && sameCollectionArtifactIdentity(r.data.artifact, write.artifact));
    if (row) apply(view, null, null, f, row.data.reservationId);
  });
}
