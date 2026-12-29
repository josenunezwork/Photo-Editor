/**
 * The outlines people showed for photos of a project (Review's "Show the Product…"), one per photo. Each is bound to
 * the photo's exact pixels: a changed original finds none, and the old one goes. On this device only, never sent.
 */
import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';

const FAILED = 'The outlines shown for this project are unavailable.';
const STORE = 'outlines';

export interface ShownOutlineKey {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly photoId: string;
}

/** The outline as the person saw it: 0 or 255, at the size it was shown. */
export interface ShownOutline {
  readonly width: number;
  readonly height: number;
  readonly alpha: Uint8Array;
  /** Where the window asked the person to look, and they kept the outline. */
  readonly places?: readonly { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }[];
}

interface StoredOutline extends ShownOutlineKey {
  readonly v: 1;
  readonly pixelDigest: string;
  readonly width: number;
  readonly height: number;
  /** One bit for each pixel, row after row. */
  readonly bits: Uint8Array;
  readonly places?: readonly { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }[];
}

const database = createIndexedDbEnvelope({
  databaseName: 'gimpshop-shown-outlines',
  version: 1,
  messages: { unavailable: FAILED, openFailed: FAILED, blocked: FAILED, timeout: FAILED, transactionAborted: FAILED, transactionFailed: FAILED },
  upgrade(db) { db.createObjectStore(STORE, { keyPath: ['projectId', 'projectCreatedAt', 'photoId'] }); },
});
const ask = <T>(request: IDBRequest<T>) => idbRequestResult(request, FAILED);
const keyOf = ({ projectId, projectCreatedAt, photoId }: ShownOutlineKey) => [projectId, projectCreatedAt, photoId];

export async function saveShownOutline(key: ShownOutlineKey, pixelDigest: string, { width, height, alpha, places }: ShownOutline): Promise<void> {
  const bits = new Uint8Array(Math.ceil(alpha.length / 8));
  for (let i = 0; i < alpha.length; i += 1) if (alpha[i]! >= 128) bits[i >> 3]! |= 1 << (i & 7);
  const { projectId, projectCreatedAt, photoId } = key;
  const row: StoredOutline = { v: 1, projectId, projectCreatedAt, photoId, pixelDigest, width, height, bits, ...(places?.length ? { places } : {}) };
  await database.transact(STORE, 'readwrite', tx => ask(tx.objectStore(STORE).put(row)));
}

/** The outline shown for exactly these pixels, or null. One shown for other pixels of this photo is deleted. */
export async function readShownOutline(key: ShownOutlineKey, { pixelDigest }: { readonly pixelDigest: string }): Promise<ShownOutline | null> {
  try {
    const row = await database.transact(STORE, 'readonly', tx => ask(tx.objectStore(STORE).get(keyOf(key)) as IDBRequest<StoredOutline | undefined>));
    if (!row) return null;
    const { v, width, height, bits } = row;
    // A newer version of the app made it, and will read it again.
    if (v !== 1) return null;
    if (row.pixelDigest !== pixelDigest || !(bits instanceof Uint8Array) || bits.length !== Math.ceil(width * height / 8)) {
      await deleteShownOutlines(key, [key.photoId]);
      return null;
    }
    const alpha = new Uint8Array(width * height);
    for (let i = 0; i < alpha.length; i += 1) if (bits[i >> 3]! & (1 << (i & 7))) alpha[i] = 255;
    return { width, height, alpha, ...(row.places ? { places: row.places } : {}) };
  } catch { return null; }
}

/** Deletes the outlines of these photos, or of the whole project. */
export async function deleteShownOutlines({ projectId, projectCreatedAt }: Omit<ShownOutlineKey, 'photoId'>, photoIds?: readonly string[]): Promise<void> {
  await database.transact(STORE, 'readwrite', async tx => {
    const store = tx.objectStore(STORE);
    if (photoIds) for (const id of photoIds) store.delete([projectId, projectCreatedAt, id]);
    else store.delete(IDBKeyRange.bound([projectId, projectCreatedAt], [projectId, projectCreatedAt, []]));
  });
}
